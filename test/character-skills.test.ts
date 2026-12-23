import type { SkillEffect } from "../src/types";
import { describe, test, expect, beforeAll, afterAll } from "bun:test";
import { CLASSES, getClass, getSkill, getEffectiveSkill, getUnlockedPassiveRank, SKILLS_PER_CLASS } from "../src/data/classes";
import { GROWTH_WEIGHTS } from "../src/data/growthWeights";
import { BALANCE } from "../src/data/balanceConfig";
import { STATUS_EFFECTS, getStatusEffect, statusDisplayName } from "../src/data/statusEffects";
import { createCharacter } from "../src/engine/party";
import { getActorByRef, startCombat, queueAction, resolveRound, autoResolveTargets, livingMonsterRefs, livingCharacterRefs, applySkillEffects, clearCombatResources, spawnAdditionalSummon } from "../src/engine/combat";
import { mitigatedOffense, getFearTier, rollHits, getFearAccuracyPenalty, isHelpfulStatusEffect, resolveSkillEffect, applyStatusEffectToActor } from "../src/engine/resolver";
import type { CombatantRef, LogEntry, SkillDefinition, Character } from "../src/types";
import type { Actor } from "../src/engine/resolver";
import { makeCtx, spawnInto, pickAnyAction, withoutDamageRolls } from "./helpers";
import { getSummonArchetype, getSummonSkill, getSummonCast, SUMMON_CASTS } from "../src/data/summons";
import { spawnMonster } from "../src/data/monsters";

// Tests below push mock entries onto STATUS_EFFECTS/CLASSES[0].skills; Bun shares module state across test files, so truncate back afterwards.
const initialStatusEffectsCount = STATUS_EFFECTS.length;
const initialKnightSkillsCount = CLASSES[0]!.skills.length;
afterAll(() => {
  STATUS_EFFECTS.length = initialStatusEffectsCount;
  CLASSES[0]!.skills.length = initialKnightSkillsCount;
});

const gameplayEffects = (effects: SkillEffect[] | undefined) => effects?.map(({ animation, ...effect }) => effect);

describe("new skill mechanics", () => {
  test("Interpose marks the ally and records the Knight as its source", () => {
    const { ctx } = makeCtx();
    const knight = ctx.party.find((p) => p.classId === "knight")!;
    const rat = spawnInto(ctx, "dungeon-rat");
    const combat = startCombat("r1", [rat.id], ctx, false);
    const self: CombatantRef = { kind: "character", id: knight.id };
    const mage = ctx.party.find((p) => p.classId === "mage")!;
    queueAction(combat, self, "interpose", [{ kind: "character", id: mage.id }], ctx);
    resolveRound(combat, ctx);

    expect(combat.log.some((l) => l.text.includes("gains the Interposed effect"))).toBe(true);
    expect(mage.activeStatusEffects.find((s) => s.statusEffectId === "interposed")?.sourceId).toBe(knight.id);
  });

  test("Prayer lowers the ally's fear, fortifies them for 2 rounds, and goes on cooldown", () => {
    const { ctx } = makeCtx();
    const acolyte = createCharacter("prayer-test", "Acolyte Test", getClass("acolyte"), 1);
    ctx.party.push(acolyte);
    const knight = ctx.party.find((p) => p.classId === "knight")!;
    knight.survival.fear = 50;
    const rat = spawnInto(ctx, "dungeon-rat");
    rat.attack = 0;
    const combat = startCombat("r1", [rat.id], ctx, false);
    const acolyteRef: CombatantRef = { kind: "character", id: acolyte.id };
    const allyRef: CombatantRef = { kind: "character", id: knight.id };
    expect(queueAction(combat, acolyteRef, "prayer", [allyRef], ctx)).toBeNull();
    resolveRound(combat, ctx);

    expect(knight.survival.fear).toBeLessThan(40);
    expect(knight.activeStatusEffects.some((s) => s.statusEffectId === "fortify")).toBe(true);
    expect(acolyte.cooldownsRemaining["prayer"]).toBe(1);

    resolveRound(combat, ctx);
    expect(knight.activeStatusEffects.some((s) => s.statusEffectId === "fortify")).toBe(false);
    expect(acolyte.cooldownsRemaining["prayer"]).toBe(0);
  });

  test("Healing Draught heals on cast, then again at the start of each of the next 2 rounds, scaled off the caster", () => {
    const { ctx } = makeCtx();
    const doctor = createCharacter("draught-test", "Doctor Test", getClass("plague-doctor"), 1);
    ctx.party.push(doctor);
    doctor.magicPower = 50;
    const knight = ctx.party.find((p) => p.classId === "knight")!;
    knight.maxHp = 1000;
    knight.magicPower = 0; // a tick reading the bearer's magicPower would heal only the flat 7
    const rat = spawnInto(ctx, "dungeon-rat");
    rat.activeStatusEffects.push({ statusEffectId: "stunned", turnsRemaining: 10 }); // its bites would blur the HP being measured
    const combat = startCombat("r1", [rat.id], ctx, false);
    const doctorRef: CombatantRef = { kind: "character", id: doctor.id };
    const allyRef: CombatantRef = { kind: "character", id: knight.id };
    const perHeal = 7 + 50 * 0.4;

    knight.hp = 100;
    expect(queueAction(combat, doctorRef, "healing-draught", [allyRef], ctx)).toBeNull();
    resolveRound(combat, ctx);
    expect(knight.hp).toBe(100 + perHeal);
    expect(knight.activeStatusEffects.some((s) => s.statusEffectId === "mending")).toBe(true);

    doctor.magicPower = 0; // the snapshot taken on cast is what keeps scaling the ticks
    resolveRound(combat, ctx);
    expect(knight.hp).toBe(100 + 2 * perHeal);
    resolveRound(combat, ctx);
    expect(knight.hp).toBe(100 + 3 * perHeal);
    expect(knight.activeStatusEffects.some((s) => s.statusEffectId === "mending")).toBe(false);

    resolveRound(combat, ctx);
    expect(knight.hp).toBe(100 + 3 * perHeal);
  });

  test("stuns status makes the bearer skip their turn entirely", () => {
    const { ctx } = makeCtx();
    const rogue = ctx.party.find((p) => p.classId === "rogue")!;
    rogue.activeStatusEffects.push({ statusEffectId: "stunned", turnsRemaining: 1 });
    const rat = spawnInto(ctx, "dungeon-rat");
    const combat = startCombat("r1", [rat.id], ctx, false);
    const enemyRef = livingMonsterRefs(combat, ctx)[0]!;
    queueAction(combat, { kind: "character", id: rogue.id }, "stab", [enemyRef], ctx);
    for (const ref of livingCharacterRefs(combat, ctx)) {
      if (ref.id === rogue.id) continue;
      const { skillId, targets } = pickAnyAction(ctx, combat, ref);
      queueAction(combat, ref, skillId, targets, ctx);
    }
    resolveRound(combat, ctx);
    expect(combat.log.some((l) => l.text.includes("is stunned"))).toBe(true);
    expect(combat.log.some((l) => l.text.includes("Rogue") && l.text.includes("uses"))).toBe(false);
  });

  test("Poison Coat buff makes a landed hit auto-apply Poisoned", () => {
    const { ctx } = makeCtx();
    const rogue = ctx.party.find((p) => p.classId === "rogue")!;
    // A physical-resistant monster, so it survives round 1 for round 2's Poison Coat proc.
    const tanky = spawnInto(ctx, "lesser-golem");
    tanky.hp = tanky.maxHp = 1000;
    const combat = startCombat("r1", [tanky.id], ctx, false);
    const self: CombatantRef = { kind: "character", id: rogue.id };

    for (const ref of livingCharacterRefs(combat, ctx)) {
      if (ref.id === rogue.id) queueAction(combat, self, "poison-coat", [self], ctx);
      else {
        const { skillId, targets } = pickAnyAction(ctx, combat, ref);
        queueAction(combat, ref, skillId, targets, ctx);
      }
    }
    resolveRound(combat, ctx);
    expect(rogue.activeStatusEffects.some((s) => s.statusEffectId === "poison-coated")).toBe(true);

    const enemyRef = livingMonsterRefs(combat, ctx)[0]!;
    for (const ref of livingCharacterRefs(combat, ctx)) {
      if (ref.id === rogue.id) queueAction(combat, self, "knife-throw", [enemyRef], ctx);
      else {
        const { skillId, targets } = pickAnyAction(ctx, combat, ref);
        queueAction(combat, ref, skillId, targets, ctx);
      }
    }
    resolveRound(combat, ctx);
    const enemyActor = getActorByRef(enemyRef, ctx);
    expect(enemyActor.activeStatusEffects.some((s) => s.statusEffectId === "poisoned")).toBe(true);
  });

  test("dual-relation skill (Purify) damages when aimed at an enemy, cleanses when aimed at an ally", () => {
    const { ctx } = makeCtx();
    const acolyte = createCharacter("cp-test", "Acolyte Test", getClass("acolyte"), 10);
    ctx.party.push(acolyte);
    const knight = ctx.party.find((p) => p.classId === "knight")!;
    knight.activeStatusEffects.push({ statusEffectId: "burning", turnsRemaining: 2 });

    const tanky = spawnInto(ctx, "skeleton-guard");
    const combat = startCombat("r1", [tanky.id], ctx, false);
    const acolyteRef: CombatantRef = { kind: "character", id: acolyte.id };

    const enemyRef = livingMonsterRefs(combat, ctx)[0]!;
    const hpBefore = getActorByRef(enemyRef, ctx).hp;
    expect(queueAction(combat, acolyteRef, "purify", [enemyRef], ctx)).toBeNull();
    resolveRound(combat, ctx);
    expect(getActorByRef(enemyRef, ctx).hp).toBeLessThan(hpBefore);

    const allyRef: CombatantRef = { kind: "character", id: knight.id };
    expect(queueAction(combat, acolyteRef, "purify", [allyRef], ctx)).toBeNull();
    resolveRound(combat, ctx);
    expect(knight.activeStatusEffects.some((s) => s.statusEffectId === "burning")).toBe(false);
  });

  test("Purify strips the debuff, not an earlier-applied buff, when the ally carries both", () => {
    const { ctx } = makeCtx();
    const acolyte = createCharacter("cp-test2", "Acolyte Test", getClass("acolyte"), 10);
    ctx.party.push(acolyte);
    const knight = ctx.party.find((p) => p.classId === "knight")!;
    // Buff applied BEFORE the debuff, so a naive "remove index 0" would strip the wrong one.
    knight.activeStatusEffects.push({ statusEffectId: "guard", turnsRemaining: 3 });
    knight.activeStatusEffects.push({ statusEffectId: "burning", turnsRemaining: 2 });

    const tanky = spawnInto(ctx, "skeleton-guard");
    const combat = startCombat("r1", [tanky.id], ctx, false);
    const acolyteRef: CombatantRef = { kind: "character", id: acolyte.id };
    const allyRef: CombatantRef = { kind: "character", id: knight.id };

    expect(queueAction(combat, acolyteRef, "purify", [allyRef], ctx)).toBeNull();
    resolveRound(combat, ctx);

    expect(knight.activeStatusEffects.some((s) => s.statusEffectId === "burning")).toBe(false);
    expect(knight.activeStatusEffects.some((s) => s.statusEffectId === "guard")).toBe(true);
    expect(knight.activeStatusEffects.some((s) => s.statusEffectId === "absolved")).toBe(true);
  });

  test("Purify keeps an ally's buffs when it has no debuff to strip", () => {
    const { ctx } = makeCtx();
    const acolyte = createCharacter("cp-test3", "Acolyte Test", getClass("acolyte"), 10);
    ctx.party.push(acolyte);
    const knight = ctx.party.find((p) => p.classId === "knight")!;
    knight.activeStatusEffects.push({ statusEffectId: "guard", turnsRemaining: 3 }); // no debuff present

    const tanky = spawnInto(ctx, "skeleton-guard");
    const combat = startCombat("r1", [tanky.id], ctx, false);
    const acolyteRef: CombatantRef = { kind: "character", id: acolyte.id };
    const allyRef: CombatantRef = { kind: "character", id: knight.id };

    expect(queueAction(combat, acolyteRef, "purify", [allyRef], ctx)).toBeNull();
    resolveRound(combat, ctx);

    expect(knight.activeStatusEffects.some((s) => s.statusEffectId === "guard")).toBe(true);
  });

  test("ultimate skills always hit even at high fear, but scale damage down instead of missing", () => {
    const damageAtFear = (fear: number) => {
      const { ctx } = makeCtx();
      ctx.rng.next = () => 0.5;
      const knight = createCharacter("knight-test", "Knight", getClass("knight"), 35);
      ctx.party[ctx.party.findIndex((p) => p.classId === "knight")] = knight;
      knight.mp = 999;
      knight.survival.fear = fear;
      const skeleton = spawnInto(ctx, "skeleton-guard");
      skeleton.hp = skeleton.maxHp = 100000;
      applyStatusEffectToActor(skeleton, "stunned", 99, { log: [] });
      const combat = startCombat("r1", [skeleton.id], ctx, false);
      const enemyRef: CombatantRef = { kind: "monster", id: skeleton.id };
      expect(queueAction(combat, { kind: "character", id: knight.id }, "sword-judgment", [enemyRef], ctx)).toBeNull();
      const hpBefore = skeleton.hp;
      resolveRound(combat, ctx);
      expect(combat.log.some((l) => l.text.includes("misses its attack"))).toBe(false);
      return hpBefore - skeleton.hp;
    };

    const fullPowerDamage = damageAtFear(0);
    const actualDamage = damageAtFear(99);
    expect(actualDamage).toBeGreaterThan(0);
    expect(actualDamage).toBeLessThan(fullPowerDamage);
  });

  test("an ultimate's fear-tier penalty scales its whole power budget (offenseMultiplierPercent-based portion included), not just its flat amount", () => {
    const { ctx } = makeCtx();
    ctx.rng.next = () => 0.5;
    const knight = ctx.party.find((p) => p.classId === "knight")!;
    knight.unlockedSkillIds.push("sword-judgment"); // rank 1
    knight.mp = 999;
    knight.survival.fear = 99;
    // Not skeleton-guard: its physical weakness would inflate damage past what this isolates.
    const enemy = spawnInto(ctx, "vampire-bat");
    enemy.hp = enemy.maxHp = 100000;
    const combat = startCombat("r1", [enemy.id], ctx, false);
    const enemyRef: CombatantRef = { kind: "monster", id: enemy.id };
    const enemyActor = getActorByRef(enemyRef, ctx);
    // Scaling only `amount` would leave the offense term at full strength.
    const effect = getEffectiveSkill(getSkill("sword-judgment"), knight.level).effects!.find((effect) => effect.kind === "damage")!;
    const multiplier = BALANCE.combat.ultimateMultiplierByFearTier[getFearTier(knight.survival.fear) - 1]!;
    const amountOnlyScaledDamage = Math.max(1, Math.round((effect.amount ?? 0) * multiplier) + mitigatedOffense(knight.attack * ((effect.offenseMultiplierPercent ?? 100) / 100), enemyActor.defense));

    expect(queueAction(combat, { kind: "character", id: knight.id }, "sword-judgment", [enemyRef], ctx)).toBeNull();
    const hpBefore = enemyActor.hp;
    resolveRound(combat, ctx);
    const actualDamage = hpBefore - enemyActor.hp;

    expect(actualDamage).toBeLessThan(amountOnlyScaledDamage);
  });

  test("the damage log line names the skill that dealt it, so it's clear which attack landed", () => {
    const { ctx } = makeCtx();
    const rogue = ctx.party.find((p) => p.classId === "rogue")!;
    const rat = spawnInto(ctx, "dungeon-rat");
    const combat = startCombat("r1", [rat.id], ctx, false);
    const enemyRef: CombatantRef = { kind: "monster", id: rat.id };

    queueAction(combat, { kind: "character", id: rogue.id }, "knife-throw", [enemyRef], ctx);
    resolveRound(combat, ctx);

    expect(combat.log.some((l) => /^Dungeon Rat takes \d+ damage from Rogue's Knife Throw\.$/.test(l.text))).toBe(true);
  });

  test("a plain basic attack (no skillName passed to resolveSkillEffect) keeps the old damage log wording", () => {
    const { ctx } = makeCtx();
    const rogue = ctx.party.find((p) => p.classId === "rogue")!;
    const rat = spawnInto(ctx, "dungeon-rat");
    const log: LogEntry[] = [];

    resolveSkillEffect({ kind: "damage", amount: 0 }, rat, rogue, { log });

    expect(log.some((l) => new RegExp(`^${rogue.name} takes \\d+ damage from Dungeon Rat\\.$`).test(l.text))).toBe(true);
  });

  test("Storm-Empowered's on-hit splash names its source in the damage log, hyphen dropped", () => {
    const { ctx } = makeCtx();
    const viking = ctx.party.find((p) => p.classId === "viking")!;
    viking.mp = 999;
    const rat = spawnInto(ctx, "dungeon-rat");
    const self: CombatantRef = { kind: "character", id: viking.id };
    const enemyRef: CombatantRef = { kind: "monster", id: rat.id };
    const combat = startCombat("r1", [rat.id], ctx, false);

    queueAction(combat, self, "lightning-axe", [self], ctx);
    resolveRound(combat, ctx);
    const logBefore = combat.log.length;
    queueAction(combat, self, "axe-slash", [enemyRef], ctx);
    resolveRound(combat, ctx);

    const newLines = combat.log.slice(logBefore).map((l) => l.text);
    expect(newLines.some((t) => /^Dungeon Rat takes \d+ damage from Viking's Axe Slash\.$/.test(t))).toBe(true);
    expect(newLines.some((t) => /^Dungeon Rat takes \d+ damage from Viking's Storm Empowered\.$/.test(t))).toBe(true);
  });
});

describe("queued action refund when it never executes", () => {
  test("skill mp is never spent when the last monster dies to a faster ally before the caster's own turn comes up", () => {
    const { ctx } = makeCtx();
    const knight = ctx.party.find((p) => p.classId === "knight")!;
    const rogue = ctx.party.find((p) => p.classId === "rogue")!;
    knight.speed = 999;
    rogue.speed = 1;
    const rat = spawnInto(ctx, "dungeon-rat");
    rat.hp = 1;
    const combat = startCombat("r1", [rat.id], ctx, false);
    const ratRef: CombatantRef = { kind: "monster", id: rat.id };

    const rogueMpBefore = rogue.mp;
    queueAction(combat, { kind: "character", id: knight.id }, "slash", [ratRef], ctx);
    expect(queueAction(combat, { kind: "character", id: rogue.id }, "knife-throw", [ratRef], ctx)).toBeNull();
    expect(rogue.mp).toBe(rogueMpBefore);

    resolveRound(combat, ctx);

    expect(combat.outcome).toBe("victory");
    expect(combat.log.some((l) => l.text.includes(rogue.name))).toBe(false);
    expect(rogue.mp).toBe(rogueMpBefore);
  });

  test("skill mp is never spent when a singleAlly heal's target is already dead", () => {
    const { ctx } = makeCtx();
    const acolyte = createCharacter("acolyte1", "Acolyte", getClass("acolyte"));
    ctx.party.push(acolyte);
    const knight = ctx.party.find((p) => p.classId === "knight")!;
    const knightRef: CombatantRef = { kind: "character", id: knight.id };
    const monster = spawnInto(ctx, "skeleton-guard");
    const combat = startCombat("r1", [monster.id], ctx, false);

    const acolyteMpBefore = acolyte.mp;
    expect(queueAction(combat, { kind: "character", id: acolyte.id }, "heal", [knightRef], ctx)).toBeNull();
    expect(acolyte.mp).toBe(acolyteMpBefore);

    knight.hp = 0;
    knight.isAlive = false;
    resolveRound(combat, ctx);

    expect(combat.outcome).toBeUndefined();
    expect(combat.log.some((l) => l.text.includes(acolyte.name) && l.text.includes("wasted"))).toBe(true);
    expect(acolyte.mp).toBe(acolyteMpBefore);
  });

  test("skill mp and cooldown are never spent when the caster is stunned before acting", () => {
    const { ctx } = makeCtx();
    const knight = ctx.party.find((p) => p.classId === "knight")!;
    knight.activeStatusEffects.push({ statusEffectId: "stunned", turnsRemaining: 1 });
    const rat = spawnInto(ctx, "dungeon-rat");
    const combat = startCombat("r1", [rat.id], ctx, false);
    const selfRef: CombatantRef = { kind: "character", id: knight.id };

    const mpBefore = knight.mp;
    const mageRef: CombatantRef = { kind: "character", id: ctx.party.find((p) => p.classId === "mage")!.id };
    expect(queueAction(combat, selfRef, "interpose", [mageRef], ctx)).toBeNull();
    expect(knight.mp).toBe(mpBefore);
    expect(knight.cooldownsRemaining["interpose"]).toBeUndefined();

    resolveRound(combat, ctx);

    expect(combat.log.some((l) => l.text.includes("is stunned"))).toBe(true);
    expect(knight.mp).toBe(mpBefore);
    expect(knight.cooldownsRemaining["interpose"]).toBeUndefined();
  });
});

describe("skill rank resolution", () => {
  const mockSkill: SkillDefinition = {
    id: "mock-skill",
    name: "Mock Skill",
    description: "",
    mpCost: 5,
    target: "singleEnemy",
    effects: [{ kind: "damage", amount: 10 }],
    slot: 1,
    unlockLevel: 1,
    ranks: [
      { rank: 1, unlockLevel: 1, mpCost: 5, effects: [{ kind: "damage", amount: 10 }] },
      { rank: 2, unlockLevel: 7, mpCost: 6, effects: [{ kind: "damage", amount: 13 }] },
      { rank: 3, unlockLevel: 15, mpCost: 7, effects: [{ kind: "damage", amount: 16 }] },
    ],
  };

  test("below rank-2 threshold resolves to rank-1 numbers", () => {
    const effective = getEffectiveSkill(mockSkill, 6);
    expect(effective.mpCost).toBe(5);
    expect(gameplayEffects(effective.effects)).toEqual([{ kind: "damage", amount: 10 }]);
  });

  test("at/above rank-2 threshold but below rank-3 resolves to rank-2 numbers", () => {
    const effective = getEffectiveSkill(mockSkill, 7);
    expect(effective.mpCost).toBe(6);
    expect(gameplayEffects(effective.effects)).toEqual([{ kind: "damage", amount: 13 }]);
    expect(getEffectiveSkill(mockSkill, 14).mpCost).toBe(6);
  });

  test("at/above rank-3 threshold resolves to rank-3 numbers", () => {
    const effective = getEffectiveSkill(mockSkill, 15);
    expect(effective.mpCost).toBe(7);
    expect(gameplayEffects(effective.effects)).toEqual([{ kind: "damage", amount: 16 }]);
    expect(getEffectiveSkill(mockSkill, 100).mpCost).toBe(7);
  });

  test("a skill with no ranks is returned unchanged", () => {
    const noRanks = getSkill("slash");
    expect(getEffectiveSkill(noRanks, 100)).toBe(noRanks);
  });

  test("a rank switching to a different effects array doesn't leak the previous rank's effects", () => {
    const mixedSkill: SkillDefinition = {
      id: "mock-mixed-skill",
      name: "Mock Mixed Skill",
      description: "",
      mpCost: 5,
      target: "singleAllyOrEnemy",
      effects: [{ kind: "heal", amount: 10, appliesToRelation: "ally" }, { kind: "damage", amount: 10, appliesToRelation: "enemy" }],
      slot: 1,
      unlockLevel: 1,
      ranks: [
        { rank: 1, unlockLevel: 1, mpCost: 5, effects: [{ kind: "heal", amount: 10, appliesToRelation: "ally" }, { kind: "damage", amount: 10, appliesToRelation: "enemy" }] },
        { rank: 2, unlockLevel: 7, mpCost: 6, effects: [{ kind: "damage", amount: 13 }] },
      ],
    };
    const rank2 = getEffectiveSkill(mixedSkill, 7);
    expect(gameplayEffects(rank2.effects)).toEqual([{ kind: "damage", amount: 13 }]);
  });
});


describe("onHitAoeDamage, conditionalBonus, lifestealPercent, accuracyPenaltyPercent", () => {
  withoutDamageRolls();
  beforeAll(() => {
    STATUS_EFFECTS.push(
      { id: "test-conditional-buff", name: "Test Conditional Buff", description: "", perTurnEffects: [] },
      { id: "test-blinded", name: "Test Blinded", description: "", perTurnEffects: [], accuracyPenaltyPercent: 60 },
    );
  });
  test("onHitAoeDamage splashes once for a multi-hit cast", () => {
    const { ctx } = makeCtx();
    const knight = ctx.party.find((p) => p.classId === "knight")!;
    knight.magicPower = 0;
    knight.activeStatusEffects.push({ statusEffectId: "storm-empowered", turnsRemaining: 3 });
    const rat = spawnInto(ctx, "dungeon-rat");
    const other = spawnInto(ctx, "dungeon-rat");
    rat.hp = rat.maxHp = other.hp = other.maxHp = 1000;
    other.defense = 0;
    const combat = startCombat("r1", [rat.id, other.id], ctx, false);
    const skill = { ...getSkill("slash"), alwaysHits: true, effects: [{ kind: "damage" as const, amount: 1, offenseMultiplierPercent: 0, hitCountRange: { min: 3, max: 3 } }] };
    applySkillEffects(skill, knight, [rat], combat, ctx, combat.log);
    expect(combat.log.filter((entry) => entry.hit?.targetId === rat.id)).toHaveLength(4);
    expect(other.hp).toBe(994);
  });
  test("onHitAoeDamage: a landed hit splashes AoE damage to every living enemy", () => {
    STATUS_EFFECTS.push({
      id: "test-storm-empowered",
      name: "Test Storm-Empowered",
      description: "",
      perTurnEffects: [],
      onHitAoeDamage: { amount: 6, isMagic: true, ignoreDefensePercent: 30 },
    });
    const { ctx } = makeCtx();
    const knight = ctx.party.find((p) => p.classId === "knight")!;
    knight.activeStatusEffects.push({ statusEffectId: "test-storm-empowered", turnsRemaining: 3 });
    const rat1 = spawnInto(ctx, "dungeon-rat");
    const rat2 = spawnInto(ctx, "dungeon-rat");
    const combat = startCombat("r1", [rat1.id, rat2.id], ctx, false);
    const enemyRefs = livingMonsterRefs(combat, ctx);
    const hpBefore = enemyRefs.map((r) => getActorByRef(r, ctx).hp);

    queueAction(combat, { kind: "character", id: knight.id }, "slash", [enemyRefs[0]!], ctx);
    resolveRound(combat, ctx);

    for (let i = 0; i < enemyRefs.length; i++) {
      expect(getActorByRef(enemyRefs[i]!, ctx).hp).toBeLessThan(hpBefore[i]!);
    }
  });

  test("onHitAoeDamage: an AoE skill splashes once per cast, not once per target", () => {
    STATUS_EFFECTS.push({
      id: "test-storm-empowered-aoe",
      name: "Test Storm-Empowered AoE",
      description: "",
      perTurnEffects: [],
      onHitAoeDamage: { amount: 6, isMagic: true, ignoreDefensePercent: 30 },
    });
    const { ctx } = makeCtx();
    const knight = ctx.party.find((p) => p.classId === "knight")!;
    knight.mp = 999;
    knight.unlockedSkillIds.push("heavy-charge");
    knight.activeStatusEffects.push({ statusEffectId: "test-storm-empowered-aoe", turnsRemaining: 3 });
    const rat1 = spawnInto(ctx, "dungeon-rat");
    const rat2 = spawnInto(ctx, "dungeon-rat");
    rat1.maxHp = 500;
    rat1.hp = 500;
    rat2.maxHp = 500;
    rat2.hp = 500;
    const combat = startCombat("r1", [rat1.id, rat2.id], ctx, false);
    const self: CombatantRef = { kind: "character", id: knight.id };
    const targets = autoResolveTargets("allEnemies", self, combat, ctx) ?? [];

    const directDmg = Math.max(1, Math.round(mitigatedOffense(knight.attack * 0.75, rat1.defense) + 21));
    const splashDmg = Math.max(1, Math.round(mitigatedOffense(knight.magicPower, rat1.defense * 0.7) + 6));

    queueAction(combat, self, "heavy-charge", targets, ctx);
    resolveRound(combat, ctx);

    const dmgTaken1 = 500 - getActorByRef({ kind: "monster", id: rat1.id }, ctx).hp;
    const dmgTaken2 = 500 - getActorByRef({ kind: "monster", id: rat2.id }, ctx).hp;

    expect(dmgTaken1).toBe(directDmg + splashDmg);
    expect(dmgTaken2).toBe(directDmg + splashDmg);
  });

  test("onHitAoeDamage: splash damage is scoped to the current combat's enemies, not every monster on the floor", () => {
    STATUS_EFFECTS.push({
      id: "test-storm-empowered-scope",
      name: "Test Storm-Empowered Scope",
      description: "",
      perTurnEffects: [],
      onHitAoeDamage: { amount: 6, isMagic: true, ignoreDefensePercent: 30 },
    });
    const { ctx, monsters } = makeCtx();
    const offFloor = monsters.slice(0, 2);
    const offFloorHpBefore = offFloor.map((m) => m.hp);

    const knight = ctx.party.find((p) => p.classId === "knight")!;
    knight.activeStatusEffects.push({ statusEffectId: "test-storm-empowered-scope", turnsRemaining: 3 });
    const rat = spawnInto(ctx, "dungeon-rat");
    const combat = startCombat("r1", [rat.id], ctx, false);

    queueAction(combat, { kind: "character", id: knight.id }, "slash", [{ kind: "monster", id: rat.id }], ctx);
    resolveRound(combat, ctx);

    for (let i = 0; i < offFloor.length; i++) {
      expect(offFloor[i]!.hp).toBe(offFloorHpBefore[i]!);
    }
  });

  test("onHitAoeDamage: offenseMultiplierPercent scales the splash's magicPower contribution, same as a skill's own damage effect", () => {
    STATUS_EFFECTS.push({
      id: "test-storm-empowered-scaled",
      name: "Test Storm-Empowered Scaled",
      description: "",
      perTurnEffects: [],
      onHitAoeDamage: { amount: 6, isMagic: true, ignoreDefensePercent: 30, offenseMultiplierPercent: 50 },
    });
    const { ctx } = makeCtx();
    const knight = ctx.party.find((p) => p.classId === "knight")!;
    knight.magicPower = 100;
    knight.activeStatusEffects.push({ statusEffectId: "test-storm-empowered-scaled", turnsRemaining: 3 });
    const rat = spawnInto(ctx, "dungeon-rat");
    rat.maxHp = 500;
    rat.hp = 500;
    const combat = startCombat("r1", [rat.id], ctx, false);

    const splashDmg = Math.max(1, Math.round(mitigatedOffense(knight.magicPower * 0.5, rat.defense * 0.7) + 6));
    queueAction(combat, { kind: "character", id: knight.id }, "slash", [{ kind: "monster", id: rat.id }], ctx);
    resolveRound(combat, ctx);

    const slash = getSkill("slash").effects!.find(e => e.kind === "damage")!;
    const offense = knight.attack * ((slash.offenseMultiplierPercent ?? 100) / 100);
    const basicAttackDmg = Math.max(1, Math.round(mitigatedOffense(offense, rat.defense)));
    const dmgTaken = 500 - getActorByRef({ kind: "monster", id: rat.id }, ctx).hp;
    expect(dmgTaken).toBe(basicAttackDmg + splashDmg);
  });

  test("conditionalBonus: adds ignoreDefensePercent when the required status is active, and keeps it when consumesStatus is absent", () => {
    CLASSES[0]!.skills.push({
      id: "test-conditional-skill",
      name: "Test Conditional Skill",
      description: "",
      mpCost: 0,
      target: "singleEnemy",
      effects: [{ kind: "damage", amount: 10 }],
      slot: 1,
      unlockLevel: 1,
      conditionalBonus: { requiresStatusId: "test-conditional-buff", ignoreDefensePercentBonus: 30 },
    });

    const { ctx } = makeCtx();
    const knight = ctx.party.find((p) => p.classId === "knight")!;
    knight.unlockedSkillIds.push("test-conditional-skill");
    knight.activeStatusEffects.push({ statusEffectId: "test-conditional-buff", turnsRemaining: 3 });
    const tanky = spawnInto(ctx, "skeleton-guard");
    // Hand-set defense, high enough that ignoreDefensePercent crosses a rounding boundary whatever the archetype's base stats.
    tanky.defense = 30;
    const combat = startCombat("r1", [tanky.id], ctx, false);
    const enemyRef = livingMonsterRefs(combat, ctx)[0]!;
    const hpBefore = getActorByRef(enemyRef, ctx).hp;
    const noBonusDamage = Math.max(1, Math.round(mitigatedOffense(knight.attack, getActorByRef(enemyRef, ctx).defense)) + 10);

    queueAction(combat, { kind: "character", id: knight.id }, "test-conditional-skill", [enemyRef], ctx);
    resolveRound(combat, ctx);
    const actualDamage = hpBefore - getActorByRef(enemyRef, ctx).hp;

    expect(actualDamage).toBeGreaterThan(noBonusDamage);
    expect(knight.activeStatusEffects.some((s) => s.statusEffectId === "test-conditional-buff")).toBe(true);
  });

  test("conditionalBonus: consumesStatus removes the status after casting", () => {
    CLASSES[0]!.skills.push({
      id: "test-consuming-skill",
      name: "Test Consuming Skill",
      description: "",
      mpCost: 0,
      target: "singleEnemy",
      effects: [{ kind: "damage", amount: 10 }],
      slot: 1,
      unlockLevel: 1,
      isUltimate: true,
      conditionalBonus: { requiresStatusId: "test-conditional-buff", ignoreDefensePercentBonus: 60, consumesStatus: true },
    });

    const { ctx } = makeCtx();
    const knight = ctx.party.find((p) => p.classId === "knight")!;
    knight.unlockedSkillIds.push("test-consuming-skill");
    knight.activeStatusEffects.push({ statusEffectId: "test-conditional-buff", turnsRemaining: 3 });
    const rat = spawnInto(ctx, "dungeon-rat");
    const combat = startCombat("r1", [rat.id], ctx, false);
    const enemyRef = livingMonsterRefs(combat, ctx)[0]!;
    const hpBefore = getActorByRef(enemyRef, ctx).hp;

    queueAction(combat, { kind: "character", id: knight.id }, "test-consuming-skill", [enemyRef], ctx);
    resolveRound(combat, ctx);

    expect(getActorByRef(enemyRef, ctx).hp).toBeLessThan(hpBefore);
    expect(knight.activeStatusEffects.some((s) => s.statusEffectId === "test-conditional-buff")).toBe(false);
  });

  test("conditionalBonus: consumesStatus does NOT remove the status if the bonus effect never actually connects", () => {
    CLASSES[0]!.skills.push({
      id: "test-whiff-consuming-skill",
      name: "Test Whiff Consuming Skill",
      description: "",
      mpCost: 0,
      target: "singleEnemy",
      effects: [{ kind: "damage", amount: 10, chance: 0 }],
      slot: 1,
      unlockLevel: 1,
      conditionalBonus: { requiresStatusId: "test-conditional-buff", ignoreDefensePercentBonus: 60, consumesStatus: true },
    });

    const { ctx } = makeCtx();
    const knight = ctx.party.find((p) => p.classId === "knight")!;
    knight.unlockedSkillIds.push("test-whiff-consuming-skill");
    knight.activeStatusEffects.push({ statusEffectId: "test-conditional-buff", turnsRemaining: 3 });
    const rat = spawnInto(ctx, "dungeon-rat");
    const combat = startCombat("r1", [rat.id], ctx, false);
    const enemyRef = livingMonsterRefs(combat, ctx)[0]!;
    const hpBefore = getActorByRef(enemyRef, ctx).hp;

    queueAction(combat, { kind: "character", id: knight.id }, "test-whiff-consuming-skill", [enemyRef], ctx);
    resolveRound(combat, ctx);

    expect(getActorByRef(enemyRef, ctx).hp).toBe(hpBefore);
    expect(knight.activeStatusEffects.some((s) => s.statusEffectId === "test-conditional-buff")).toBe(true);
  });

  test("lifestealPercent heals the source by the given % of dealt damage, capped at maxHp", () => {
    const { ctx } = makeCtx();
    const bat = spawnInto(ctx, "black-bat");
    const rat = spawnInto(ctx, "dungeon-rat");
    bat.hp = 1;
    const log: LogEntry[] = [];
    const dealt = resolveSkillEffect({ kind: "damage", amount: 2, lifestealPercent: 50 }, bat, rat, { log });
    expect(bat.hp).toBe(Math.min(bat.maxHp, 1 + Math.round(dealt * 0.5)));
    expect(log.some((l) => l.kind === "heal")).toBe(true);
  });

  test("lifestealPercent heal is capped at the source's maxHp", () => {
    const { ctx } = makeCtx();
    const bat = spawnInto(ctx, "black-bat");
    const rat = spawnInto(ctx, "dungeon-rat");
    bat.hp = bat.maxHp;
    const log: LogEntry[] = [];
    resolveSkillEffect({ kind: "damage", amount: 2, lifestealPercent: 50 }, bat, rat, { log });
    expect(bat.hp).toBe(bat.maxHp);
  });

  test("rollHits: a monster with no accuracyPenaltyPercent status always hits", () => {
    const { ctx } = makeCtx();
    const rat = spawnInto(ctx, "dungeon-rat");
    expect(rollHits(rat, () => 0)).toBe(true);
  });

  test("rollHits: a monster carrying an accuracyPenaltyPercent status misses below the threshold, hits at/above it", () => {
    const { ctx } = makeCtx();
    const rat = spawnInto(ctx, "dungeon-rat");
    rat.activeStatusEffects.push({ statusEffectId: "test-blinded", turnsRemaining: 2 });
    expect(rollHits(rat, () => 0.5)).toBe(false);
    expect(rollHits(rat, () => 0.7)).toBe(true);
  });

  test("rollHits: a character's fear penalty and accuracyPenaltyPercent status combine, clamped at 100%", () => {
    const { ctx } = makeCtx();
    const knight = ctx.party.find((p) => p.classId === "knight")!;
    knight.survival.fear = 50;
    knight.activeStatusEffects.push({ statusEffectId: "test-blinded", turnsRemaining: 2 });
    expect(getFearAccuracyPenalty(getFearTier(knight.survival.fear))).toBeCloseTo(0.1);
    expect(rollHits(knight, () => 0.65)).toBe(false);
    expect(rollHits(knight, () => 0.75)).toBe(true);

    knight.activeStatusEffects.push({ statusEffectId: "test-blinded", turnsRemaining: 2 });
    expect(rollHits(knight, () => 0.99)).toBe(false);
  });

  test("isHelpfulStatusEffect: a status with only accuracyPenaltyPercent set is a debuff, not a buff", () => {
    expect(isHelpfulStatusEffect(getStatusEffect("test-blinded"))).toBe(false);
  });

  test("isHelpfulStatusEffect: a stat cut written only as a share of the stat is a debuff, not a buff", () => {
    const shareOnly = { ...getStatusEffect("weakened"), perTurnEffects: [{ kind: "modifyCombatStat" as const, combatStat: "attack" as const, amount: 0, minPercent: -15 }] };
    expect(isHelpfulStatusEffect(shareOnly)).toBe(false);
  });

  test("a monster's basicAttack rolls rollHits: never misses without accuracyPenaltyPercent, can miss when Blinded", () => {
    let missWithoutBlinded = 0;
    let missWithBlinded = 0;
    for (let seed = 0; seed < 40; seed++) {
      const plain = makeCtx(seed).ctx;
      const zombiePlain = spawnInto(plain, "zombie");
      const combatPlain = startCombat("r1", [zombiePlain.id], plain, false);
      resolveRound(combatPlain, plain);
      if (combatPlain.log.some((l) => l.text.includes("misses its attack"))) missWithoutBlinded++;

      const blinded = makeCtx(seed).ctx;
      const zombieBlinded = spawnInto(blinded, "zombie");
      zombieBlinded.activeStatusEffects.push({ statusEffectId: "blinded", turnsRemaining: 2 });
      const combatBlinded = startCombat("r1", [zombieBlinded.id], blinded, false);
      resolveRound(combatBlinded, blinded);
      if (combatBlinded.log.some((l) => l.text.includes("misses its attack"))) missWithBlinded++;
    }
    expect(missWithoutBlinded).toBe(0);
    expect(missWithBlinded).toBeGreaterThan(0);
  });
});


describe("Knight skill ranks", () => {
  test("Interpose ranks lengthen the interposed status at lv7/lv15", () => {
    const skill = getSkill("interpose");
    for (const [level, mp, turns] of [[1, 5, 2], [7, 10, 3], [15, 14, 4]] as const) {
      expect(getEffectiveSkill(skill, level).mpCost).toBe(mp);
      expect(gameplayEffects(getEffectiveSkill(skill, level).effects)).toEqual([{ kind: "applyStatusEffect", statusEffectId: "interposed", durationTurns: turns }]);
    }
  });

  test("Sword Judgment ranks resolve to dmg 40/55/70 + weakened-ii at lv35/70/100", () => {
    const skill = getSkill("sword-judgment");
    expect(gameplayEffects(getEffectiveSkill(skill, 35).effects)).toEqual([{ kind: "damage", amount: 40, offenseMultiplierPercent: 115 }, { kind: "applyStatusEffect", statusEffectId: "weakened-ii", chance: 0.5, durationTurns: 2 }]);
    expect(gameplayEffects(getEffectiveSkill(skill, 70).effects)).toEqual([{ kind: "damage", amount: 55, offenseMultiplierPercent: 130 }, { kind: "applyStatusEffect", statusEffectId: "weakened-ii", chance: 0.65, durationTurns: 2 }]);
    expect(gameplayEffects(getEffectiveSkill(skill, 100).effects)).toEqual([{ kind: "damage", amount: 70, offenseMultiplierPercent: 155 }, { kind: "applyStatusEffect", statusEffectId: "weakened-ii", chance: 0.85, durationTurns: 2, onHitDurationTurns: 0 }]);
  });
});


describe("Mage skill ranks", () => {
  test("Fireball ranks resolve dmg/mp/burn-chance at lv1/7/15", () => {
    const skill = getSkill("fireball");
    expect(getEffectiveSkill(skill, 1)).toMatchObject({
      mpCost: 8,
      effects: [
        { kind: "damage", amount: 10 },
        { kind: "applyStatusEffect", statusEffectId: "burning", chance: 0.3 },
      ],
    });
    expect(getEffectiveSkill(skill, 7)).toMatchObject({
      mpCost: 15,
      effects: [
        { kind: "damage", amount: 13 },
        { kind: "applyStatusEffect", statusEffectId: "burning", chance: 0.4 },
      ],
    });
    expect(getEffectiveSkill(skill, 15)).toMatchObject({
      mpCost: 20,
      effects: [
        { kind: "damage", amount: 16 },
        { kind: "applyStatusEffect", statusEffectId: "burning", chance: 0.5 },
      ],
    });
  });

  test("Ice Age ranks resolve dmg 25/35/45 at lv35/70/100, each chilling every target", () => {
    const skill = getSkill("ice-age");
    const chill = { kind: "applyStatusEffect" as const, statusEffectId: "chilled", durationTurns: 2 };
    expect(gameplayEffects(getEffectiveSkill(skill, 35).effects)).toEqual([{ kind: "damage", amount: 25, offenseMultiplierPercent: 130, damageType: "ice" }, chill]);
    expect(gameplayEffects(getEffectiveSkill(skill, 70).effects)).toEqual([{ kind: "damage", amount: 35, offenseMultiplierPercent: 150, damageType: "ice" }, chill]);
    expect(gameplayEffects(getEffectiveSkill(skill, 100).effects)).toEqual([{ kind: "damage", amount: 45, offenseMultiplierPercent: 175, damageType: "ice" }, chill]);
  });
});


/** Checks shape and range only, never tuned numbers, so a legitimate rebalance doesn't break it. */
function expectValidCharacterBase(cls: ReturnType<typeof getClass>) {
  for (const key of ["baseAttack", "baseDefense", "baseMaxHp", "baseMaxMp", "baseMagicPower", "baseAggro", "baseSpeed"] as const) {
    expect(Number.isFinite(cls[key])).toBe(true);
    expect(cls[key]).toBeGreaterThanOrEqual(0);
  }
  const gw = GROWTH_WEIGHTS.classGrowthWeights[cls.id]!;
  expect(Object.keys(gw).sort()).toEqual(["attack", "defense", "magicPower", "maxHp", "maxMp"]);
  for (const value of Object.values(gw)) {
    expect(Number.isFinite(value)).toBe(true);
    expect(value).toBeGreaterThanOrEqual(0);
  }
}

describe("Rogue rebalance + Plague Doctor class base", () => {
  test("Rogue has valid base stats and growth weights", () => {
    expectValidCharacterBase(getClass("rogue"));
  });

  test("Plague Doctor has valid base stats, growth weights, and 7 skills", () => {
    const doc = getClass("plague-doctor");
    expectValidCharacterBase(doc);
    expect(doc.skills.length).toBe(SKILLS_PER_CLASS);
  });

  test("blinded status has accuracyPenaltyPercent 60, no perTurnEffects", () => {
    const blinded = getStatusEffect("blinded");
    expect(blinded.accuracyPenaltyPercent).toBe(60);
    expect(blinded.perTurnEffects).toEqual([]);
    expect(isHelpfulStatusEffect(blinded)).toBe(false);
  });

  test("Fire Vial ranks resolve dmg/burn% at lv1/7/15", () => {
    const skill = getSkill("fire-vial");
    expect(gameplayEffects(getEffectiveSkill(skill, 1).effects)).toEqual([
      { kind: "damage", amount: 10, offenseMultiplierPercent: 90, damageType: "fire", onReaction: { precededBy: { statusEffectId: "flammable", durationTurns: 3 } } },
      { kind: "applyStatusEffect", statusEffectId: "burning", chance: 0.6, durationTurns: 2 },
    ]);
    expect(gameplayEffects(getEffectiveSkill(skill, 7).effects)).toEqual([
      { kind: "damage", amount: 12, offenseMultiplierPercent: 95, damageType: "fire", onReaction: { precededBy: { statusEffectId: "flammable", durationTurns: 3 } } },
      { kind: "applyStatusEffect", statusEffectId: "burning", chance: 0.7, durationTurns: 2 },
    ]);
    expect(gameplayEffects(getEffectiveSkill(skill, 15).effects)).toEqual([
      { kind: "damage", amount: 16, offenseMultiplierPercent: 105, damageType: "fire", onReaction: { precededBy: { statusEffectId: "flammable", durationTurns: 3 } } },
      { kind: "applyStatusEffect", statusEffectId: "burning", chance: 0.8, durationTurns: 2 },
    ]);
  });

  test("Total Plague ranks resolve ally/enemy effects (via appliesToRelation) at lv35/100", () => {
    const skill = getSkill("total-plague");
    expect(gameplayEffects(getEffectiveSkill(skill, 35).effects)).toEqual([
      { kind: "damage", amount: 15, offenseMultiplierPercent: 85, appliesToRelation: "enemy", onReaction: { precededBy: { statusEffectId: "systemic-collapse", durationTurns: 3 } } },
      { kind: "applyStatusEffect", statusEffectId: "poisoned", chance: 0.8, durationTurns: 3, appliesToRelation: "enemy" },
      { kind: "applyStatusEffect", statusEffectId: "burning", chance: 0.8, durationTurns: 2, appliesToRelation: "enemy" },
      { kind: "heal", amount: 20, offenseMultiplierPercent: 60, appliesToRelation: "ally" },
      { kind: "removeStatusEffect", appliesToRelation: "ally" },
    ]);
    expect(gameplayEffects(getEffectiveSkill(skill, 100).effects)).toEqual([
      { kind: "damage", amount: 25, offenseMultiplierPercent: 110, appliesToRelation: "enemy", onReaction: { precededBy: { statusEffectId: "systemic-collapse", durationTurns: 3 } } },
      { kind: "applyStatusEffect", statusEffectId: "poisoned", chance: 0.9, durationTurns: 3, appliesToRelation: "enemy" },
      { kind: "applyStatusEffect", statusEffectId: "burning", chance: 0.9, durationTurns: 2, appliesToRelation: "enemy" },
      { kind: "heal", amount: 31, offenseMultiplierPercent: 70, appliesToRelation: "ally" },
      { kind: "removeStatusEffect", appliesToRelation: "ally" },
    ]);
  });

  test("Blinding Vial, when its proc succeeds, applies blinded to the target and logs it as a debuff", () => {
    let found = false;
    for (let seed = 0; seed < 50 && !found; seed++) {
      const { ctx } = makeCtx(seed);
      const doc = ctx.party.find((p) => p.classId === "plague-doctor")!;
      doc.unlockedSkillIds.push("blinding-vial");
      doc.mp = 999;
      const tanky = spawnInto(ctx, "skeleton-guard");
      const combat = startCombat("r1", [tanky.id], ctx, false);
      const enemyRef = livingMonsterRefs(combat, ctx)[0]!;
      queueAction(combat, { kind: "character", id: doc.id }, "blinding-vial", [enemyRef], ctx);
      resolveRound(combat, ctx);
      const enemyActor = getActorByRef(enemyRef, ctx);
      if (!enemyActor.activeStatusEffects.some((s) => s.statusEffectId === "blinded")) continue;
      found = true;
      expect(combat.log.some((l) => l.text.includes("gains the Blinded effect") && l.kind === "debuff")).toBe(true);
    }
    expect(found).toBe(true);
  });

  test("blinded's accuracyPenaltyPercent makes the bearer miss more via rollHits", () => {
    const { ctx } = makeCtx();
    const rat = spawnInto(ctx, "dungeon-rat");
    rat.activeStatusEffects.push({ statusEffectId: "blinded", turnsRemaining: 2 });
    expect(rollHits(rat, () => 0.5)).toBe(false);
    expect(rollHits(rat, () => 0.7)).toBe(true);
  });

  test("Total Plague heals+cures allies and damages+afflicts enemies in the same cast", () => {
    let found = false;
    for (let seed = 0; seed < 50 && !found; seed++) {
      const { ctx } = makeCtx(seed);
      const doc = ctx.party.find((p) => p.classId === "plague-doctor")!;
      doc.unlockedSkillIds.push("total-plague");
      doc.mp = 999;
      const knight = ctx.party.find((p) => p.classId === "knight")!;
      knight.activeStatusEffects.push({ statusEffectId: "weakened", turnsRemaining: 2 });
      knight.hp = 1;
      const tanky = spawnInto(ctx, "skeleton-guard");
      const combat = startCombat("r1", [tanky.id], ctx, false);
      const docRef: CombatantRef = { kind: "character", id: doc.id };
      const targets = autoResolveTargets("allAlliesAndEnemies", docRef, combat, ctx) ?? [];
      queueAction(combat, docRef, "total-plague", targets, ctx);
      resolveRound(combat, ctx);

      expect(combat.log.some((l) => l.text.startsWith(knight.name) && l.text.includes("recovers"))).toBe(true);
      expect(knight.activeStatusEffects.some((s) => s.statusEffectId === "weakened")).toBe(false);
      const enemyRef = livingMonsterRefs(combat, ctx)[0]!;
      const enemyActor = getActorByRef(enemyRef, ctx);
      if (!enemyActor.activeStatusEffects.some((s) => s.statusEffectId === "poisoned" || s.statusEffectId === "burning")) continue;
      found = true;
    }
    expect(found).toBe(true);
  });
});


describe("Viking class", () => {
  withoutDamageRolls();
  test("Viking has valid base stats, growth weights, and 7 skills", () => {
    const viking = getClass("viking");
    expectValidCharacterBase(viking);
    expect(viking.skills.length).toBe(SKILLS_PER_CLASS);
  });

  test("Lightning Axe applies storm-empowered + storm-recoil at rank 1", () => {
    const skill = getSkill("lightning-axe");
    expect(gameplayEffects(getEffectiveSkill(skill, 1).effects)).toEqual([
      { kind: "applyStatusEffect", statusEffectId: "storm-empowered", durationTurns: 3 },
      { kind: "applyStatusEffect", statusEffectId: "storm-recoil", durationTurns: 1 },
    ]);
  });

  test("Lightning Axe ranks reference storm-empowered-ii/iii, storm-recoil unchanged", () => {
    const skill = getSkill("lightning-axe");
    expect(gameplayEffects(getEffectiveSkill(skill, 7).effects)).toEqual([
      { kind: "applyStatusEffect", statusEffectId: "storm-empowered-ii", durationTurns: 3 },
      { kind: "applyStatusEffect", statusEffectId: "storm-recoil", durationTurns: 1 },
    ]);
    expect(gameplayEffects(getEffectiveSkill(skill, 15).effects)).toEqual([
      { kind: "applyStatusEffect", statusEffectId: "storm-empowered-iii", durationTurns: 3 },
      { kind: "applyStatusEffect", statusEffectId: "storm-recoil", durationTurns: 1 },
    ]);
  });

  test("Thunder God's Fury has consumesStatus conditionalBonus and ranks resolve dmg 36/50/65", () => {
    const skill = getSkill("thunder-gods-fury");
    expect(skill.conditionalBonus).toEqual({ requiresStatusId: "storm-empowered", ignoreDefensePercentBonus: 60, consumesStatus: true });
    expect(gameplayEffects(getEffectiveSkill(skill, 35).effects)).toEqual([{ kind: "damage", amount: 36, offenseMultiplierPercent: 100, damageType: "lightning" }]);
    expect(gameplayEffects(getEffectiveSkill(skill, 70).effects)).toEqual([{ kind: "damage", amount: 50, offenseMultiplierPercent: 125, damageType: "lightning" }]);
    expect(gameplayEffects(getEffectiveSkill(skill, 100).effects)).toEqual([{ kind: "damage", amount: 65, offenseMultiplierPercent: 160, damageType: "lightning" }]);
  });

  test("Frenzied Slash/Throw Axe/Spinning Axe ranks resolve dmg+deep-wound%", () => {
    const slash = getSkill("frenzied-slash");
    expect(gameplayEffects(getEffectiveSkill(slash, 7).effects)).toEqual([
      { kind: "damage", amount: 14, offenseMultiplierPercent: 100 },
      { kind: "applyStatusEffect", statusEffectId: "deep-wound", chance: 0.85, durationTurns: 3 },
    ]);
    expect(gameplayEffects(getEffectiveSkill(slash, 15).effects)).toEqual([
      { kind: "damage", amount: 18, offenseMultiplierPercent: 105 },
      { kind: "applyStatusEffect", statusEffectId: "deep-wound", chance: 1, durationTurns: 3 },
    ]);

    const throwAxe = getSkill("throw-axe");
    expect(gameplayEffects(getEffectiveSkill(throwAxe, 25).effects)).toEqual([{ kind: "damage", amount: 20, offenseMultiplierPercent: 110 }]);
    expect(gameplayEffects(getEffectiveSkill(throwAxe, 45).effects)).toEqual([{ kind: "damage", amount: 25, offenseMultiplierPercent: 120 }]);

    const spinAxe = getSkill("spinning-axe");
    expect(gameplayEffects(getEffectiveSkill(spinAxe, 50).effects)).toEqual([
      { kind: "damage", amount: 22, offenseMultiplierPercent: 75 },
      { kind: "applyStatusEffect", statusEffectId: "deep-wound", chance: 0.55, durationTurns: 3 },
    ]);
    expect(gameplayEffects(getEffectiveSkill(spinAxe, 75).effects)).toEqual([
      { kind: "damage", amount: 35, offenseMultiplierPercent: 90 },
      { kind: "applyStatusEffect", statusEffectId: "deep-wound", chance: 0.7, durationTurns: 3 },
    ]);
  });

  test("storm-empowered-ii/iii, bleeding and deep-wound statuses exist with the documented fields", () => {
    expect(getStatusEffect("storm-empowered-ii").onHitAoeDamage).toEqual({ amount: 8, isMagic: true, offenseMultiplierPercent: 90, ignoreDefensePercent: 30, damageType: "lightning", animation: "storm" });
    expect(getStatusEffect("storm-empowered-iii").onHitAoeDamage).toEqual({ amount: 10, isMagic: true, offenseMultiplierPercent: 100, ignoreDefensePercent: 30, damageType: "lightning", animation: "storm" });
    expect(getStatusEffect("bleeding").perTurnEffects).toEqual([{ kind: "damage", amount: 6, maxHpPercent: 2, damageType: "bleed", animation: "bleed" }]);
    expect(getStatusEffect("bleeding").stackable).toBe(true);
    expect(getStatusEffect("bleeding").maxStacks).toBe(5);
    expect(getStatusEffect("bleeding").perStackBonusPercent).toBe(100);
    expect(getStatusEffect("deep-wound").woundOnHit).toEqual({ amount: 4, minMaxHpPercent: 2, maxMaxHpPercent: 3, fullAtHpPercent: 20, damageType: "bleed", animation: "deep-wound" });
    expect(getStatusEffect("deep-wound").stackable).toBeUndefined();
  });

  describe("Deep Wound", () => {
    const attacker = { attack: 0, magicPower: 0 } as unknown as Actor;
    const woundedRat = (hp: number) => {
      const rat = spawnMonster("dungeon-rat", 1);
      rat.maxHp = 500;
      rat.hp = hp;
      rat.activeStatusEffects.push({ statusEffectId: "deep-wound", turnsRemaining: 3 });
      return rat;
    };
    const woundLines = (log: LogEntry[]) => log.filter((l) => l.text.includes("Deep Wound tears open"));

    test("a hit it survives at full HP tears it for 4 + 2% max HP, on its own log line", () => {
      const rat = woundedRat(500);
      const log: LogEntry[] = [];
      resolveSkillEffect({ kind: "damage", amount: 1 }, attacker, rat as unknown as Actor, { log });
      expect(woundLines(log).map((l) => l.text)).toEqual(["Dungeon Rat's Deep Wound tears open for 14 damage."]);
      expect(rat.hp).toBe(500 - 1 - 14);
    });

    test("at 20% HP or below the wound reaches 3% max HP", () => {
      const rat = woundedRat(101);
      const log: LogEntry[] = [];
      resolveSkillEffect({ kind: "damage", amount: 1 }, attacker, rat as unknown as Actor, { log });
      expect(rat.hp).toBe(100 - 19);
    });

    test("a killing hit opens nothing", () => {
      const rat = woundedRat(1);
      const log: LogEntry[] = [];
      resolveSkillEffect({ kind: "damage", amount: 1 }, attacker, rat as unknown as Actor, { log });
      expect(woundLines(log)).toEqual([]);
    });

    test("a race fully resistant to bleed never takes the status", () => {
      const skeleton = spawnMonster("skeleton", 1);
      resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId: "deep-wound", durationTurns: 3 }, attacker, skeleton as unknown as Actor, { log: [] });
      expect(skeleton.activeStatusEffects.some((s) => s.statusEffectId === "deep-wound")).toBe(false);
    });
  });

  test("full combat sequence: Lightning Axe -> Frenzied Slash -> Thunder God's Fury", () => {
    const { ctx } = makeCtx();
    const viking = ctx.party.find((p) => p.classId === "viking")!;
    viking.mp = 999;
    viking.unlockedSkillIds.push("thunder-gods-fury");
    const rat1 = spawnInto(ctx, "dungeon-rat");
    const rat2 = spawnInto(ctx, "dungeon-rat");
    const combat = startCombat("r1", [rat1.id, rat2.id], ctx, false);
    const self: CombatantRef = { kind: "character", id: viking.id };
    const rat1Ref: CombatantRef = { kind: "monster", id: rat1.id };

    queueAction(combat, self, "lightning-axe", [self], ctx);
    resolveRound(combat, ctx);
    expect(combat.log.some((l) => l.text.includes("gains the Storm-Empowered effect"))).toBe(true);
    expect(viking.activeStatusEffects.some((s) => s.statusEffectId === "storm-empowered")).toBe(true);

    const rat2HpBefore = getActorByRef({ kind: "monster", id: rat2.id }, ctx).hp;
    queueAction(combat, self, "frenzied-slash", [rat1Ref], ctx);
    resolveRound(combat, ctx);
    expect(combat.log.some((l) => l.text.includes("misses"))).toBe(false);
    const rat2HpAfter = getActorByRef({ kind: "monster", id: rat2.id }, ctx).hp;
    expect(rat2HpAfter).toBeLessThan(rat2HpBefore);
    expect(viking.activeStatusEffects.some((s) => s.statusEffectId === "storm-empowered")).toBe(true);

    const ultimateTargets = autoResolveTargets("allEnemies", self, combat, ctx) ?? [];
    queueAction(combat, self, "thunder-gods-fury", ultimateTargets, ctx);
    resolveRound(combat, ctx);
    expect(combat.log.some((l) => l.text.includes("Thunder God's Fury"))).toBe(true);
    expect(viking.activeStatusEffects.some((s) => s.statusEffectId === "storm-empowered")).toBe(false);
  });

  test("rank-resolution picks up Viking's rank-2/3 numbers at the correct character level", () => {
    const skill = getSkill("throw-axe");
    const character = createCharacter("vk-test", "Viking Test", getClass("viking"), 25);
    expect(gameplayEffects(getEffectiveSkill(skill, character.level).effects)).toEqual([{ kind: "damage", amount: 20, offenseMultiplierPercent: 110 }]);
  });

  test("conditionalBonus still triggers on the rank-2 buff variant", () => {
    const { ctx } = makeCtx();
    const viking = ctx.party.find((p) => p.classId === "viking")!;
    viking.level = 10;
    viking.mp = 999;
    const rat = spawnInto(ctx, "dungeon-rat");
    rat.defense = 15;
    rat.maxHp = 500;
    rat.hp = 500;
    const combat = startCombat("r1", [rat.id], ctx, false);
    const self: CombatantRef = { kind: "character", id: viking.id };
    const enemyRef: CombatantRef = { kind: "monster", id: rat.id };

    queueAction(combat, self, "lightning-axe", [self], ctx);
    resolveRound(combat, ctx);
    expect(viking.activeStatusEffects.some((s) => s.statusEffectId === "storm-empowered-ii")).toBe(true);

    // storm-empowered's splash also hits this enemy, so check the direct hit's damage from the log, not the HP delta.
    const withBonusDamage = Math.max(1, Math.round(14 + mitigatedOffense(viking.attack, rat.defense * 0.7)));
    const noBonusDamage = Math.max(1, Math.round(14 + mitigatedOffense(viking.attack, rat.defense)));
    expect(withBonusDamage).toBeGreaterThan(noBonusDamage);

    const logBefore = combat.log.length;
    queueAction(combat, self, "frenzied-slash", [enemyRef], ctx);
    resolveRound(combat, ctx);
    const directHitLine = combat.log.slice(logBefore).find((l) => /^Dungeon Rat takes \d+ damage from Viking's Frenzied Slash\.$/.test(l.text));
    const directDamage = Number(directHitLine!.text.match(/takes (\d+) damage/)![1]);

    expect(directDamage).toBe(withBonusDamage);
  });

  test("consumesStatus still removes the rank-3 buff variant", () => {
    const { ctx } = makeCtx();
    const viking = ctx.party.find((p) => p.classId === "viking")!;
    viking.level = 40;
    viking.mp = 999;
    viking.unlockedSkillIds.push("thunder-gods-fury");
    const rat1 = spawnInto(ctx, "dungeon-rat");
    const rat2 = spawnInto(ctx, "dungeon-rat");
    const combat = startCombat("r1", [rat1.id, rat2.id], ctx, false);
    const self: CombatantRef = { kind: "character", id: viking.id };

    queueAction(combat, self, "lightning-axe", [self], ctx);
    resolveRound(combat, ctx);
    expect(viking.activeStatusEffects.some((s) => s.statusEffectId === "storm-empowered-iii")).toBe(true);

    const ultimateTargets = autoResolveTargets("allEnemies", self, combat, ctx) ?? [];
    queueAction(combat, self, "thunder-gods-fury", ultimateTargets, ctx);
    resolveRound(combat, ctx);

    expect(viking.activeStatusEffects.some((s) => s.statusEffectId.startsWith("storm-empowered"))).toBe(false);
  });
});


describe("Rogue skill ranks + poison exclusivity", () => {
  test("Poison Bomb ranks deal upfront damage and apply poisoned-ii/iii, exclusive to this skill", () => {
    const bomb = getSkill("poison-bomb");
    expect(gameplayEffects(getEffectiveSkill(bomb, 20).effects)).toEqual([
      { kind: "damage", amount: 12, offenseMultiplierPercent: 50 },
      { kind: "applyStatusEffect", statusEffectId: "poisoned", durationTurns: 3 },
    ]);
    expect(gameplayEffects(getEffectiveSkill(bomb, 50).effects)).toEqual([
      { kind: "damage", amount: 22, offenseMultiplierPercent: 60 },
      { kind: "applyStatusEffect", statusEffectId: "poisoned-ii", durationTurns: 3 },
    ]);
    expect(gameplayEffects(getEffectiveSkill(bomb, 75).effects)).toEqual([
      { kind: "damage", amount: 35, offenseMultiplierPercent: 70 },
      { kind: "applyStatusEffect", statusEffectId: "poisoned-iii", durationTurns: 3 },
    ]);
  });

  test("Poison Coat's on-hit rider applies Poison at the Coat's skill rank", () => {
    const coat = getSkill("poison-coat");
    expect(getStatusEffect("poison-coated-iii").onHitStatusEffectId).toBe("poisoned-iii");

    const { ctx } = makeCtx();
    const rogue = ctx.party.find((p) => p.classId === "rogue")!;
    rogue.unlockedSkillIds.push(coat.id);
    rogue.level = 15;
    const tanky = spawnInto(ctx, "skeleton-guard");
    const combat = startCombat("r1", [tanky.id], ctx, false);
    const self: CombatantRef = { kind: "character", id: rogue.id };
    queueAction(combat, self, "poison-coat", [self], ctx);
    resolveRound(combat, ctx);
    expect(rogue.activeStatusEffects.some((s) => s.statusEffectId === "poison-coated-iii")).toBe(true);
    expect(rogue.activeStatusEffects.some((s) => s.statusEffectId === "venom-edge-ii")).toBe(true);

    const enemyRef = livingMonsterRefs(combat, ctx)[0]!;
    queueAction(combat, self, "knife-throw", [enemyRef], ctx);
    resolveRound(combat, ctx);
    const enemyActor = getActorByRef(enemyRef, ctx);
    expect(enemyActor.activeStatusEffects.filter((s) => s.statusEffectId.startsWith("poisoned")).map((s) => s.statusEffectId)).toEqual(["poisoned-iii"]);
  });
});


describe("Acolyte skill ranks incl. appliesToRelation", () => {
  test("Heal ranks resolve heal 16/22/30 at lv1/7/15", () => {
    const skill = getSkill("heal");
    const consoled = { kind: "applyStatusEffect" as const, statusEffectId: "consoled", durationTurns: 2, excludesSummonTargets: true };
    expect(gameplayEffects(getEffectiveSkill(skill, 1).effects)).toEqual([{ kind: "heal", amount: 16, offenseMultiplierPercent: 90, highFearHealBonus: { maxBonusPercent: 40, fullBonusAtFear: 70 } }, consoled]);
    expect(gameplayEffects(getEffectiveSkill(skill, 7).effects)).toEqual([{ kind: "heal", amount: 22, offenseMultiplierPercent: 100, highFearHealBonus: { maxBonusPercent: 45, fullBonusAtFear: 70 } }, consoled]);
    expect(gameplayEffects(getEffectiveSkill(skill, 15).effects)).toEqual([{ kind: "heal", amount: 30, offenseMultiplierPercent: 115, highFearHealBonus: { maxBonusPercent: 60, fullBonusAtFear: 70 } }, consoled]);
  });

  test("Divine Descent ranks resolve ally (heal+fear) / enemy (dmg) effects at lv35/70/100", () => {
    const skill = getSkill("divine-descent");
    const consoled = { kind: "applyStatusEffect" as const, statusEffectId: "consoled", durationTurns: 2, appliesToRelation: "ally" as const, excludesSummonTargets: true };
    expect(gameplayEffects(getEffectiveSkill(skill, 35).effects)).toEqual([
      { kind: "heal", amount: 25, offenseMultiplierPercent: 75, highFearHealBonus: { maxBonusPercent: 42, fullBonusAtFear: 70 }, appliesToRelation: "ally" },
      { kind: "modifyStat", stat: "fear", amount: -15, appliesToRelation: "ally" },
      consoled,
      { kind: "damage", amount: 25, offenseMultiplierPercent: 100, appliesToRelation: "enemy", damageType: "holy" },
    ]);
    expect(gameplayEffects(getEffectiveSkill(skill, 70).effects)).toEqual([
      { kind: "heal", amount: 30, offenseMultiplierPercent: 85, highFearHealBonus: { maxBonusPercent: 46, fullBonusAtFear: 70 }, appliesToRelation: "ally" },
      { kind: "modifyStat", stat: "fear", amount: -20, appliesToRelation: "ally" },
      consoled,
      { kind: "damage", amount: 30, offenseMultiplierPercent: 115, appliesToRelation: "enemy", damageType: "holy" },
    ]);
    expect(gameplayEffects(getEffectiveSkill(skill, 100).effects)).toEqual([
      { kind: "heal", amount: 40, offenseMultiplierPercent: 95, highFearHealBonus: { maxBonusPercent: 50, fullBonusAtFear: 70 }, appliesToRelation: "ally" },
      { kind: "modifyStat", stat: "fear", amount: -25, appliesToRelation: "ally" },
      consoled,
      { kind: "damage", amount: 40, offenseMultiplierPercent: 130, appliesToRelation: "enemy", damageType: "holy" },
    ]);
  });

  test("Purify ranks resolve the enemy-side damage only, ally side always removeStatusEffect", () => {
    const skill = getSkill("purify");
    const absolved = (statusEffectId: string) => ({ kind: "applyStatusEffect" as const, statusEffectId, durationTurns: 2, appliesToRelation: "ally" as const, excludesSummonTargets: true });
    expect(gameplayEffects(getEffectiveSkill(skill, 10).effects)).toEqual([
      { kind: "removeStatusEffect", appliesToRelation: "ally" },
      absolved("absolved"),
      { kind: "damage", amount: 15, offenseMultiplierPercent: 100, appliesToRelation: "enemy", damageType: "holy" },
    ]);
    expect(gameplayEffects(getEffectiveSkill(skill, 45).effects)).toEqual([
      { kind: "removeStatusEffect", appliesToRelation: "ally" },
      absolved("absolved-iii"),
      { kind: "damage", amount: 27, offenseMultiplierPercent: 120, appliesToRelation: "enemy", damageType: "holy" },
    ]);
  });

  describe("Purify's Absolved", () => {
    const statusSkill = (statusEffectId: string, effectTarget?: SkillDefinition["target"]): SkillDefinition => ({
      id: "test-status",
      name: "Test Status",
      description: "",
      mpCost: 0,
      target: "singleEnemy",
      effects: [{ kind: "applyStatusEffect", statusEffectId, durationTurns: 2, target: effectTarget }],
      slot: 0,
      unlockLevel: 1,
    });

    function setup() {
      const { ctx } = makeCtx();
      const acolyte = ctx.party.find((c) => c.classId === "acolyte")!;
      const ally = ctx.party.find((c) => c.classId === "knight")!;
      const rat = spawnInto(ctx, "dungeon-rat");
      const combat = startCombat("r1", [rat.id], ctx, false);
      const purify = (level: number, target: Actor) => applySkillEffects(getEffectiveSkill(getSkill("purify"), level), acolyte, [target], combat, ctx, combat.log);
      /** The share of `statusEffectId` applications from the rat that land on `bearer` while it holds `absolvedId`. */
      const landRate = (bearer: Character, absolvedId: string, statusEffectId: string, trials: number, effectTarget?: SkillDefinition["target"]) => {
        let landed = 0;
        for (let i = 0; i < trials; i++) {
          bearer.activeStatusEffects = [{ statusEffectId: absolvedId, turnsRemaining: 2 }];
          applySkillEffects(statusSkill(statusEffectId, effectTarget), rat, [bearer], combat, ctx, []);
          if (bearer.activeStatusEffects.some((s) => s.statusEffectId === statusEffectId)) landed++;
        }
        return landed / trials;
      };
      return { ctx, acolyte, ally, rat, combat, purify, landRate };
    }

    test("each rank leaves its own resist for 2 turns on an ally with no debuff to strip", () => {
      for (const [level, id, percent] of [[10, "absolved", 40], [25, "absolved-ii", 50], [45, "absolved-iii", 65]] as const) {
        const { ally, purify } = setup();
        purify(level, ally);
        expect(ally.activeStatusEffects.find((s) => s.statusEffectId === id)?.turnsRemaining).toBe(2);
        expect(getStatusEffect(id).debuffResistPercent).toBe(percent);
      }
    });

    test("recasting refreshes it instead of stacking", () => {
      const { ally, purify } = setup();
      purify(10, ally);
      purify(10, ally);
      expect(ally.activeStatusEffects.filter((s) => s.statusEffectId === "absolved")).toHaveLength(1);
    });

    test("a debuff lands (1 - percent) of the time on the bearer, and a helpful status always does", () => {
      const { ally, landRate } = setup();
      const rate = landRate(ally, "absolved", "poisoned", 4000);
      expect(rate).toBeGreaterThan(0.6 - 0.04);
      expect(rate).toBeLessThan(0.6 + 0.04);
      expect(landRate(ally, "absolved", "regeneration", 500)).toBe(1);
    });

    test("a debuff with a target of its own, like Sealing Blow's stun, is resisted the same way", () => {
      const { ally, landRate } = setup();
      const rate = landRate(ally, "absolved", "poisoned", 4000, "allEnemies");
      expect(rate).toBeGreaterThan(0.6 - 0.04);
      expect(rate).toBeLessThan(0.6 + 0.04);
    });

    test("it combines with Devotion as independent chances", () => {
      const { acolyte, landRate } = setup();
      acolyte.level = 35;
      const rate = landRate(acolyte, "absolved-iii", "poisoned", 6000);
      expect(rate).toBeGreaterThan(0.21 - 0.03);
      expect(rate).toBeLessThan(0.21 + 0.03);
    });

    test("an enemy or a summon gets none of it, and it ends with the fight", () => {
      const { ctx, acolyte, ally, rat, combat, purify } = setup();
      const summon = spawnAdditionalSummon({ kind: "summon", summonCastId: "shadow-clone" }, acolyte, combat, ctx, [])!;
      purify(10, rat);
      purify(10, summon);
      expect(rat.activeStatusEffects.some((s) => s.statusEffectId === "absolved")).toBe(false);
      expect(summon.activeStatusEffects.some((s) => s.statusEffectId === "absolved")).toBe(false);
      purify(10, ally);
      clearCombatResources(ctx);
      expect(ally.activeStatusEffects.some((s) => s.statusEffectId === "absolved")).toBe(false);
    });
  });
});

describe("Archer class", () => {
  test("Archer has valid base stats and growth weights", () => {
    expectValidCharacterBase(getClass("archer"));
  });

  test("Archer has 7 skills, slot 0 is a free flat-amount basic attack", () => {
    const archer = getClass("archer");
    expect(archer.skills.length).toBe(SKILLS_PER_CLASS);
    const basic = archer.skills.find((s) => s.slot === 0)!;
    expect(basic.id).toBe("quick-shot");
    expect(basic.mpCost).toBe(0);
    expect(gameplayEffects(basic.effects)).toEqual([{ kind: "damage", amount: 0, offenseMultiplierPercent: 85 }]);
  });

  test("Aimed Shot ranks resolve dmg/critChance at lv1/7/15", () => {
    const skill = getSkill("aimed-shot");
    expect(gameplayEffects(getEffectiveSkill(skill, 1).effects)).toEqual([{ kind: "damage", amount: 15, offenseMultiplierPercent: 90, critChance: 0.3 }]);
    expect(gameplayEffects(getEffectiveSkill(skill, 7).effects)).toEqual([{ kind: "damage", amount: 20, offenseMultiplierPercent: 95, critChance: 0.35 }]);
    expect(gameplayEffects(getEffectiveSkill(skill, 15).effects)).toEqual([{ kind: "damage", amount: 25, offenseMultiplierPercent: 105, critChance: 0.4 }]);
  });

  test("Volley Shot's offense multiplier rises with rank", () => {
    const skill = getSkill("volley-shot");
    for (const [level, amount, offenseMultiplierPercent] of [[10, 10, 60], [25, 14, 70], [45, 19, 85]] as const) {
      expect(gameplayEffects(getEffectiveSkill(skill, level).effects)).toEqual([{ kind: "damage", amount, offenseMultiplierPercent }]);
    }
  });

  test("Deadeye Shot is an ultimate with guaranteed crit (critChance 1) at every rank", () => {
    const skill = getSkill("deadeye-shot");
    expect(skill.isUltimate).toBe(true);
    expect(gameplayEffects(getEffectiveSkill(skill, 35).effects)).toEqual([{ kind: "damage", amount: 25, offenseMultiplierPercent: 120, critChance: 1 }]);
    expect(gameplayEffects(getEffectiveSkill(skill, 100).effects)).toEqual([{ kind: "damage", amount: 45, offenseMultiplierPercent: 150, critChance: 1 }]);
  });

  test("overwatched/-ii/-iii trigger Overwatch with a rank-scaled shot and interrupt chance, expiring like a stat-mod buff", () => {
    for (const [id, amount, offenseMultiplierPercent, interruptChance] of [
      ["overwatched", 0, 90, 0.7],
      ["overwatched-ii", 10, 95, 0.75],
      ["overwatched-iii", 15, 100, 0.8],
    ] as const) {
      const status = getStatusEffect(id);
      expect(status.triggersOverwatch).toBe(true);
      expect(status.overwatchShot).toEqual({ amount, offenseMultiplierPercent });
      expect(status.interruptChance).toBe(interruptChance);
      expect(status.tickCategory).toBe("statMod");
    }
  });

  test("Archer is selectable and fights: Aimed Shot deals damage via a full combat round", () => {
    const { ctx } = makeCtx();
    const archer = ctx.party.find((p) => p.classId === "archer")!;
    const rat = spawnInto(ctx, "dungeon-rat");
    rat.attack = 0;
    const combat = startCombat("r1", [rat.id], ctx, false);
    const enemy = livingMonsterRefs(combat, ctx)[0]!;
    const self: CombatantRef = { kind: "character", id: archer.id };
    const hpBefore = rat.hp;
    queueAction(combat, self, "aimed-shot", [enemy], ctx);
    resolveRound(combat, ctx);
    expect(rat.hp).toBeLessThan(hpBefore);
  });
});

describe("Ninja class", () => {
  test("Ninja has valid base stats and growth weights", () => {
    expectValidCharacterBase(getClass("ninja"));
  });

  test("Ninja has 7 skills, slot 0 is a free flat-amount basic attack", () => {
    const ninja = getClass("ninja");
    expect(ninja.skills.length).toBe(SKILLS_PER_CLASS);
    const basic = ninja.skills.find((s) => s.slot === 0)!;
    expect(basic.id).toBe("kunai-strike");
    expect(basic.mpCost).toBe(0);
    expect(gameplayEffects(basic.effects)).toEqual([{ kind: "damage", amount: 0, offenseMultiplierPercent: 80 }]);
  });

  test("Throwing Knives ranks resolve dmg/offense%/extraHitChance/bleed% at lv10/25/45", () => {
    const skill = getSkill("throwing-knives");
    expect(gameplayEffects(getEffectiveSkill(skill, 10).effects)).toEqual([
      { kind: "damage", amount: 12, offenseMultiplierPercent: 80, extraHitChance: 0.4 },
      { kind: "applyStatusEffect", statusEffectId: "bleeding", chance: 0.6, durationTurns: 3 },
    ]);
    expect(gameplayEffects(getEffectiveSkill(skill, 45).effects)).toEqual([
      { kind: "damage", amount: 20, offenseMultiplierPercent: 95, extraHitChance: 0.6 },
      { kind: "applyStatusEffect", statusEffectId: "bleeding", chance: 0.8, durationTurns: 3 },
    ]);
    expect(skill.executeBonus).toBeUndefined();
  });

  test("Shuriken Storm's hitCountRange widens by rank: 1-2 / 1-3 / 2-3", () => {
    const skill = getSkill("shuriken-storm");
    expect(getEffectiveSkill(skill, 20).effects?.[0]?.hitCountRange).toEqual({ min: 1, max: 2 });
    expect(getEffectiveSkill(skill, 50).effects?.[0]?.hitCountRange).toEqual({ min: 1, max: 3 });
    expect(getEffectiveSkill(skill, 75).effects?.[0]?.hitCountRange).toEqual({ min: 2, max: 3 });
  });

  test("Death Mark is an ultimate that scales with bleeding stacks and has a bigger executeBonus", () => {
    const skill = getSkill("death-mark");
    expect(skill.isUltimate).toBe(true);
    expect(skill.executeBonus).toEqual({ hpPercentThreshold: 30, bonusDamageFlat: 30 });
    expect(gameplayEffects(getEffectiveSkill(skill, 35).effects)).toEqual([
      { kind: "damage", amount: 17, offenseMultiplierPercent: 120, scalesWithStatusStacks: { statusEffectId: "bleeding", percentPerStack: 5 } },
      { kind: "applyStatusEffect", statusEffectId: "bleeding", durationTurns: 3 },
    ]);
  });

  test("stealthed status is untargetable with a break bonus, no ordinary perTurnEffects", () => {
    const status = getStatusEffect("stealthed");
    expect(status.untargetable).toBe(true);
    expect(status.breakBonus).toEqual({ basicAttackGuaranteedCrit: true, skillDamageBonusPercent: 10 });
    expect(status.perTurnEffects).toEqual([]);
  });

  test("shadow-clone summon archetype exists with a basic-attack-only action weight table", () => {
    const archetype = getSummonArchetype("shadow-clone");
    expect(archetype.actionWeights).toEqual({ basicAttack: 1 });
  });

  test("Ninja is selectable and fights: Kunai Strike deals damage via a full combat round", () => {
    const { ctx } = makeCtx();
    const ninja = ctx.party.find((p) => p.classId === "ninja")!;
    const rat = spawnInto(ctx, "dungeon-rat");
    rat.attack = 0;
    const combat = startCombat("r1", [rat.id], ctx, false);
    const enemy = livingMonsterRefs(combat, ctx)[0]!;
    const self: CombatantRef = { kind: "character", id: ninja.id };
    const hpBefore = rat.hp;
    queueAction(combat, self, "kunai-strike", [enemy], ctx);
    resolveRound(combat, ctx);
    expect(rat.hp).toBeLessThan(hpBefore);
  });
});

describe("Summoner class", () => {
  test("Summoner has valid base stats and growth weights", () => {
    expectValidCharacterBase(getClass("summoner"));
  });

  test("Summoner has 7 skills, slot 0 is a free magic basic attack", () => {
    const summoner = getClass("summoner");
    expect(summoner.skills.length).toBe(SKILLS_PER_CLASS);
    const basic = summoner.skills.find((s) => s.slot === 0)!;
    expect(basic.id).toBe("hollow-pulse");
    expect(basic.mpCost).toBe(0);
    expect(gameplayEffects(basic.effects)).toEqual([{ kind: "damage", amount: 0, damageType: "magic", offenseMultiplierPercent: 75 }]);
  });

  test("every summon cast names a skill that actually summons it", () => {
    for (const cast of SUMMON_CASTS) {
      const skill = getSkill(cast.skillId);
      const casts = [1, 7, 15].flatMap((lvl) => (getEffectiveSkill(skill, lvl).effects ?? []).filter((e) => e.kind === "summon").flatMap((e) => e.summonCastIds ?? [e.summonCastId]));
      expect(casts).toContain(cast.id);
    }
  });

  test("Summon Goblin's cast profile carries the minion's attack% as a rising 3-rank tuple, sourced from the Summoner's magicPower", () => {
    const skill = getSkill("summon-goblin");
    const castId = getEffectiveSkill(skill, 1).effects?.[0]?.summonCastId;
    expect(castId).toBe("summon-goblin");
    // The per-rank growth lives inside the one cast profile as a tuple.
    expect(getEffectiveSkill(skill, 7).effects?.[0]?.summonCastId).toBe(castId);
    expect(getEffectiveSkill(skill, 15).effects?.[0]?.summonCastId).toBe(castId);
    const attackFormula = getSummonCast(castId!).stat.attack;
    expect(attackFormula.sourceStat).toBe("magicPower");
    expect(attackFormula.percent).toHaveLength(3);
    const [r1, r2, r3] = attackFormula.percent as [number, number, number];
    expect(r1).toBeLessThan(r2);
    expect(r2).toBeLessThan(r3);
  });

  test("Summon Hellfire Imp is an ultimate that both spawns a minion and hits allEnemies", () => {
    const skill = getSkill("summon-hellfire-imp");
    expect(skill.isUltimate).toBe(true);
    expect(skill.target).toBe("allEnemies");
    const effects = getEffectiveSkill(skill, 35).effects ?? [];
    const summonEffect = effects.find((e) => e.kind === "summon");
    expect(summonEffect).toBeDefined();
    expect(getSummonCast(summonEffect!.summonCastId!).archetypeId).toBe("hellfire-imp");
    expect(effects.some((e) => e.kind === "damage")).toBe(true);
  });

  test("summoner-mastery no longer exists as a castable skill", () => {
    expect(() => getSkill("summoner-mastery")).toThrow();
  });

  test("totem-recall exists in slot 4 and grants an attack buff to allies except summons", () => {
    const cls = getClass("summoner");
    const skill = cls.skills.find((s) => s.id === "totem-recall")!;
    expect(skill).toBeDefined();
    expect(skill.slot).toBe(4);
    const buffEffect = getEffectiveSkill(skill, 75).effects!.find((e) => e.kind === "applyStatusEffect")!;
    expect(buffEffect.statusEffectId).toBe("totems-strength");
    expect(buffEffect.target).toBe("allAllies");
    expect(buffEffect.excludesSummonTargets).toBe(true);
    expect(buffEffect.linksToCasterSummon).toBe(true);
  });

  test("every Summoner minion archetype and its signature skill(s) resolve", () => {
    for (const id of ["goblin-thrower", "stone-golem", "hellfire-imp", "healer-spirit"]) {
      const archetype = getSummonArchetype(id);
      for (const skillId of archetype.signatureSkillIds ?? []) getSummonSkill(skillId);
    }
  });

  function summonerPassiveBonusPercent(owner: Character, statName: "maxHp" | "attack"): number {
    const rank = getUnlockedPassiveRank(getClass("summoner").passiveSkill, owner.level);
    const byRank = { 0: { maxHp: 10, attack: 0 }, 1: { maxHp: 20, attack: 10 }, 2: { maxHp: 25, attack: 13 }, 3: { maxHp: 30, attack: 17 } } as const;
    return statName === "maxHp" ? byRank[rank!].maxHp : byRank[rank!].attack;
  }

  function expectedStat(castId: string, statName: "maxHp" | "attack" | "defense" | "magicPower", owner: Character, rank: number): number {
    const formula = getSummonCast(castId).stat[statName];
    const percent = Array.isArray(formula.percent) ? formula.percent[rank - 1]! : formula.percent;
    const bonusPercent = statName === "maxHp" || statName === "attack" ? summonerPassiveBonusPercent(owner, statName) : 0;
    return Math.round(formula.base + (percent / 100) * owner[formula.sourceStat] * (1 + bonusPercent / 100));
  }

  test("Summon Goblin spawns a goblin-thrower with maxHp from the Summoner's maxHp and attack from the Summoner's magicPower", () => {
    const { ctx } = makeCtx();
    const summoner = ctx.party.find((p) => p.classId === "summoner")!;
    const rat = spawnInto(ctx, "dungeon-rat");
    const combat = startCombat("r1", [rat.id], ctx, false);
    const self: CombatantRef = { kind: "character", id: summoner.id };
    queueAction(combat, self, "summon-goblin", [self], ctx);
    resolveRound(combat, ctx);
    const goblin = ctx.summons.find((s) => s.archetypeId === "goblin-thrower");
    expect(goblin).toBeDefined();
    expect(goblin!.maxHp).toBe(expectedStat("summon-goblin", "maxHp", summoner, 1));
    expect(getSummonCast("summon-goblin").stat.attack.sourceStat).toBe("magicPower");
    expect(goblin!.attack).toBe(expectedStat("summon-goblin", "attack", summoner, 1));
  });

  test("Summon Goblin at rank 2 uses rank 2's attack%, not rank 1's — resolved from the shared cast profile via the caster's level", () => {
    const { ctx } = makeCtx();
    const summoner = ctx.party.find((p) => p.classId === "summoner")!;
    summoner.level = 7; // summon-goblin's rank 2 unlockLevel
    const rat = spawnInto(ctx, "dungeon-rat");
    const combat = startCombat("r1", [rat.id], ctx, false);
    const self: CombatantRef = { kind: "character", id: summoner.id };
    queueAction(combat, self, "summon-goblin", [self], ctx);
    resolveRound(combat, ctx);
    const goblin = ctx.summons.find((s) => s.archetypeId === "goblin-thrower");
    expect(goblin).toBeDefined();
    expect(goblin!.attack).toBe(expectedStat("summon-goblin", "attack", summoner, 2));
    expect(goblin!.attack).not.toBe(expectedStat("summon-goblin", "attack", summoner, 1));
  });

  test("Summon Golem spawns a stone-golem with attack from the Summoner's magicPower too", () => {
    const { ctx } = makeCtx();
    const summoner = ctx.party.find((p) => p.classId === "summoner")!;
    summoner.level = 10;
    summoner.unlockedSkillIds.push("summon-golem");
    const rat = spawnInto(ctx, "dungeon-rat");
    const combat = startCombat("r1", [rat.id], ctx, false);
    const self: CombatantRef = { kind: "character", id: summoner.id };
    queueAction(combat, self, "summon-golem", [self], ctx);
    resolveRound(combat, ctx);
    const golem = ctx.summons.find((s) => s.archetypeId === "stone-golem");
    expect(golem).toBeDefined();
    expect(golem!.maxHp).toBe(expectedStat("summon-golem", "maxHp", summoner, 1));
    expect(getSummonCast("summon-golem").stat.attack.sourceStat).toBe("magicPower");
    expect(golem!.attack).toBe(expectedStat("summon-golem", "attack", summoner, 1));
  });

  test("Summon Spirit spawns a healer-spirit with magicPower from the Summoner's own magicPower, not attack", () => {
    const { ctx } = makeCtx();
    const summoner = ctx.party.find((p) => p.classId === "summoner")!;
    const rat = spawnInto(ctx, "dungeon-rat");
    const combat = startCombat("r1", [rat.id], ctx, false);
    const self: CombatantRef = { kind: "character", id: summoner.id };
    queueAction(combat, self, "summon-spirit", [self], ctx);
    resolveRound(combat, ctx);
    const spirit = ctx.summons.find((s) => s.archetypeId === "healer-spirit");
    expect(spirit).toBeDefined();
    expect(spirit!.magicPower).toBe(expectedStat("summon-spirit", "magicPower", summoner, 1));
  });

  test("Summoner is selectable and fights: Hollow Pulse deals damage via a full combat round", () => {
    const { ctx } = makeCtx();
    const summoner = ctx.party.find((p) => p.classId === "summoner")!;
    const rat = spawnInto(ctx, "dungeon-rat");
    rat.attack = 0;
    const combat = startCombat("r1", [rat.id], ctx, false);
    const enemy = livingMonsterRefs(combat, ctx)[0]!;
    const self: CombatantRef = { kind: "character", id: summoner.id };
    const hpBefore = rat.hp;
    queueAction(combat, self, "hollow-pulse", [enemy], ctx);
    resolveRound(combat, ctx);
    expect(rat.hp).toBeLessThan(hpBefore);
  });
});

describe("damageType tagging", () => {
  function damageEffectsOf(classId: string, skillId: string): Array<{ damageType?: string }> {
    const cls = getClass(classId);
    const skill = cls.skills.find((s) => s.id === skillId)!;
    const flat = skill.effects ?? [];
    const ranked = (skill.ranks ?? []).flatMap((r) => r.effects ?? []);
    return [...flat, ...ranked].filter((e) => e.kind === "damage");
  }

  test("Mage elemental skills carry the right damageType", () => {
    expect(damageEffectsOf("mage", "fireball").every((e) => e.damageType === "fire")).toBe(true);
    expect(damageEffectsOf("mage", "fire-pillar").every((e) => e.damageType === "fire")).toBe(true);
    expect(damageEffectsOf("mage", "lightning-bolt").every((e) => e.damageType === "lightning")).toBe(true);
    expect(damageEffectsOf("mage", "lightning-storm").every((e) => e.damageType === "lightning")).toBe(true);
    expect(damageEffectsOf("mage", "ice-age").every((e) => e.damageType === "ice")).toBe(true);
  });

  test("Arcane Bolt (mage) is isMagic, damageType magic", () => {
    const cls = getClass("mage");
    const skill = cls.skills.find((s) => s.id === "arcane-bolt")!;
    expect(skill.name).toBe("Arcane Bolt");
    expect(skill.description).toBe("A thin crack of force off the fingertips, enough to sting and little more.");
    expect(skill.isMagic).toBe(true);
    expect((skill.effects ?? [])[0]?.damageType).toBe("magic");
  });

  test("Acolyte's Smite and Summoner's Hollow Pulse are isMagic, damageType magic, at 60% / 75%", () => {
    const smite = getClass("acolyte").skills.find((s) => s.id === "smite")!;
    expect(smite.name).toBe("Smite");
    expect(smite.isMagic).toBe(true);
    expect(gameplayEffects(smite.effects)).toEqual([{ kind: "damage", amount: 0, damageType: "magic", offenseMultiplierPercent: 60 }]);

    const pulse = getClass("summoner").skills.find((s) => s.id === "hollow-pulse")!;
    expect(pulse.name).toBe("Hollow Pulse");
    expect(pulse.isMagic).toBe(true);
    expect(gameplayEffects(pulse.effects)).toEqual([{ kind: "damage", amount: 0, damageType: "magic", offenseMultiplierPercent: 75 }]);
  });

  test("Viking's Thunder God's Fury is lightning, other Viking damage skills are untagged (physical)", () => {
    expect(damageEffectsOf("viking", "thunder-gods-fury").every((e) => e.damageType === "lightning")).toBe(true);
    for (const id of ["axe-slash", "frenzied-slash", "throw-axe", "spinning-axe"]) {
      expect(damageEffectsOf("viking", id).every((e) => e.damageType === undefined)).toBe(true);
    }
  });

  test("Plague Doctor's Fire Vial is fire, Spreading Toxic Fog is poison", () => {
    expect(damageEffectsOf("plague-doctor", "fire-vial").every((e) => e.damageType === "fire")).toBe(true);
    expect(damageEffectsOf("plague-doctor", "spreading-toxic-fog").every((e) => e.damageType === "poison")).toBe(true);
  });

  test("Spreading Toxic Fog rolls poison 85% and weakened 70%, leaning to higher levels each rank", () => {
    const statuses = (level: number) => getEffectiveSkill(getSkill("spreading-toxic-fog"), level).effects!.filter((e) => e.kind === "applyStatusEffect");
    expect(statuses(15).map((e) => [e.statusEffectId, e.chance, e.durationTurns, e.rankWeights])).toEqual([["poisoned", 0.85, 3, [70, 25, 5]], ["weakened", 0.7, 2, [80, 20]]]);
    expect(statuses(40).map((e) => e.rankWeights)).toEqual([[40, 40, 20], [55, 45]]);
    expect(statuses(65).map((e) => e.rankWeights)).toEqual([[15, 40, 45], [30, 70]]);
  });

  test("Spreading Toxic Fog lands Poisoned III far more often at rank 3 than at rank 1", () => {
    const share = (level: number) => {
      const { ctx } = makeCtx(7);
      const doctor = ctx.party.find((c) => c.classId === "plague-doctor")!;
      const rats = Array.from({ length: 4 }, () => spawnInto(ctx, "dungeon-rat"));
      const combat = startCombat("r1", rats.map((r) => r.id), ctx, false);
      let third = 0;
      let poisoned = 0;
      for (let i = 0; i < 150; i++) {
        for (const rat of rats) {
          rat.maxHp = 100000;
          rat.hp = rat.maxHp;
          rat.activeStatusEffects = [];
        }
        applySkillEffects(getEffectiveSkill(getSkill("spreading-toxic-fog"), level), doctor, rats, combat, ctx, []);
        for (const rat of rats) {
          const id = rat.activeStatusEffects.find((a) => a.statusEffectId.startsWith("poisoned"))?.statusEffectId;
          if (id) poisoned++;
          if (id === "poisoned-iii") third++;
        }
      }
      return third / poisoned;
    };
    expect(share(15)).toBeLessThan(0.15);
    expect(share(65)).toBeGreaterThan(0.3);
  });

  test("leveled Poisoned keeps its numeral in the display name", () => {
    expect(statusDisplayName(getStatusEffect("poisoned-ii"))).toBe("Poisoned II");
    expect(statusDisplayName(getStatusEffect("poisoned-iii"))).toBe("Poisoned III");
  });

  test("Acolyte's Purify/Divine Descent enemy-facing damage effect is holy", () => {
    for (const skillId of ["purify", "divine-descent"]) {
      const cls = getClass("acolyte");
      const skill = cls.skills.find((s) => s.id === skillId)!;
      const damageEffects = (skill.ranks ?? []).flatMap((r) => (r.effects ?? []).filter((e) => e.kind === "damage"));
      expect(damageEffects.length).toBeGreaterThan(0);
      expect(damageEffects.every((e) => e.damageType === "holy" && e.appliesToRelation === "enemy")).toBe(true);
    }
  });

  test("status-effect DoT ticks carry the right damageType", () => {
    expect(getStatusEffect("poisoned").perTurnEffects[0]?.damageType).toBe("poison");
    expect(getStatusEffect("poisoned-ii").perTurnEffects[0]?.damageType).toBe("poison");
    expect(getStatusEffect("poisoned-iii").perTurnEffects[0]?.damageType).toBe("poison");
    expect(getStatusEffect("bleeding").perTurnEffects[0]?.damageType).toBe("bleed");
    expect(getStatusEffect("burning").perTurnEffects[0]?.damageType).toBe("fire");
    expect(getStatusEffect("acid-burn").perTurnEffects[0]?.damageType).toBe("poison");
  });

  test("storm-empowered's onHitAoeDamage carries damageType lightning", () => {
    expect(getStatusEffect("storm-empowered").onHitAoeDamage?.damageType).toBe("lightning");
    expect(getStatusEffect("storm-empowered-ii").onHitAoeDamage?.damageType).toBe("lightning");
    expect(getStatusEffect("storm-empowered-iii").onHitAoeDamage?.damageType).toBe("lightning");
  });
});

