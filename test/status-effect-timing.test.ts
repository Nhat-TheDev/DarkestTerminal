import { describe, test, expect } from "bun:test";
import { recomputeCharacterStats } from "../src/engine/party";
import { startCombat, queueAction, resolveRound } from "../src/engine/combat";
import { tickDotEffects, type Actor } from "../src/engine/resolver";
import type { CombatantRef, LogEntry, Summon } from "../src/types";
import { makeCtx, spawnInto, pinData } from "./helpers";
import { getSkill } from "../src/data/classes";
import { getStatusEffect } from "../src/data/statusEffects";

pinData(
  [getSkill("engage"), { ranks: { 0: { effects: { 1: { durationTurns: 1 } } } } }],
  [getSkill("fireball"), { ranks: { 0: { effects: { 1: { durationTurns: 2 } } } } }],
  [getSkill("poison-coat"), { ranks: { 0: { effects: { 0: { durationTurns: 3 } } }, 1: { effects: { 0: { durationTurns: 3 }, 1: { durationTurns: 3 } } } } }],
  [getStatusEffect("burning"), { perTurnEffects: { 0: { amount: 6, maxHpPercent: 3 } } }],
);

describe("status effect turn-countdown timing, per category", () => {
  test("DoT/HoT: casting round deals no damage; the tick lands at the start of the following round", () => {
    // Burning must come from a real mid-round cast, not a pre-round apply; Fireball's 30% burn chance means searching seeds.
    for (let seed = 0; seed < 300; seed++) {
      const { ctx } = makeCtx(seed);
      const mage = ctx.party.find((p) => p.classId === "mage")!;
      const rat1 = spawnInto(ctx, "dungeon-rat"); // Burning target — never attacked directly after round 1
      const rat2 = spawnInto(ctx, "dungeon-rat"); // keeps the mage busy in round 2 without touching rat1
      rat1.maxHp = 200;
      rat1.hp = 200;
      rat1.attack = 0;
      rat2.attack = 0;
      const combat = startCombat("r1", [rat1.id, rat2.id], ctx, false);
      const mageRef: CombatantRef = { kind: "character", id: mage.id };
      const rat1Ref: CombatantRef = { kind: "monster", id: rat1.id };
      const rat2Ref: CombatantRef = { kind: "monster", id: rat2.id };

      queueAction(combat, mageRef, "fireball", [rat1Ref], ctx);
      resolveRound(combat, ctx);
      const burning = rat1.activeStatusEffects.find((s) => s.statusEffectId === "burning");
      if (!burning) continue;
      expect(burning.turnsRemaining).toBe(2);
      const hpAfterRound1 = rat1.hp;

      queueAction(combat, mageRef, "arcane-bolt", [rat2Ref], ctx);
      resolveRound(combat, ctx);
      // Burning: 6 flat + 3% of rat1's 200 maxHp = 12.
      expect(rat1.hp).toBe(hpAfterRound1 - 12);
      expect(rat1.activeStatusEffects.find((s) => s.statusEffectId === "burning")?.turnsRemaining).toBe(1);
      return;
    }
    throw new Error("no seed within range produced a Burning proc on the first Fireball cast");
  });

  test("Stat-mod: a 1-turn buff is already gone by the end of its own casting round", () => {
    const { ctx } = makeCtx();
    const knight = ctx.party.find((p) => p.classId === "knight")!;
    const rat = spawnInto(ctx, "dungeon-rat");
    // A level-25 Knight kills the rat in one hit — keep it alive so the round ends normally and the 1-turn buff is expired.
    rat.maxHp = rat.hp = 50000;
    const combat = startCombat("r1", [rat.id], ctx, false);
    const self: CombatantRef = { kind: "character", id: knight.id };

    knight.level = 25;
    knight.unlockedSkillIds.push("engage");
    recomputeCharacterStats(knight, 100, null);
    knight.hp = knight.maxHp;
    knight.mp = knight.maxMp;
    queueAction(combat, self, "engage", [{ kind: "monster", id: rat.id }], ctx);
    resolveRound(combat, ctx);
    expect(combat.log.some((l) => l.text.includes("gains the Taunt effect"))).toBe(true);
    expect(knight.activeStatusEffects.some((s) => s.statusEffectId === "taunt")).toBe(false);
  });

  test("Stat-mod: a 2-turn debuff decrements every round-end with no free round", () => {
    const { ctx } = makeCtx();
    const knight = ctx.party.find((p) => p.classId === "knight")!;
    knight.activeStatusEffects.push({ statusEffectId: "weakened", turnsRemaining: 2 });
    const rat = spawnInto(ctx, "dungeon-rat");
    rat.attack = 0;
    const combat = startCombat("r1", [rat.id], ctx, false);
    const self: CombatantRef = { kind: "character", id: knight.id };
    const ratRef: CombatantRef = { kind: "monster", id: rat.id };

    queueAction(combat, self, "slash", [ratRef], ctx);
    resolveRound(combat, ctx);
    expect(knight.activeStatusEffects.find((s) => s.statusEffectId === "weakened")?.turnsRemaining).toBe(1);

    queueAction(combat, self, "slash", [ratRef], ctx);
    resolveRound(combat, ctx);
    expect(knight.activeStatusEffects.some((s) => s.statusEffectId === "weakened")).toBe(false);
  });

  test("Special, self-cast (Poison Coat): the casting round doesn't count; ticks at the caster's own next turn", () => {
    const { ctx } = makeCtx();
    const rogue = ctx.party.find((p) => p.classId === "rogue")!;
    const rat = spawnInto(ctx, "dungeon-rat");
    rat.attack = 0;
    const combat = startCombat("r1", [rat.id], ctx, false);
    const self: CombatantRef = { kind: "character", id: rogue.id };
    const ratRef: CombatantRef = { kind: "monster", id: rat.id };

    queueAction(combat, self, "poison-coat", [self], ctx);
    resolveRound(combat, ctx);
    expect(rogue.activeStatusEffects.find((s) => s.statusEffectId === "poison-coated")?.turnsRemaining).toBe(3);

    queueAction(combat, self, "stab", [ratRef], ctx);
    resolveRound(combat, ctx);
    expect(rogue.activeStatusEffects.find((s) => s.statusEffectId === "poison-coated")?.turnsRemaining).toBe(2);
  });

  test("Special, refresh: re-casting an already-active special status doesn't lose a tick to the refreshing turn", () => {
    const { ctx } = makeCtx();
    const rogue = ctx.party.find((p) => p.classId === "rogue")!;
    const rat = spawnInto(ctx, "dungeon-rat");
    rat.attack = 0;
    const combat = startCombat("r1", [rat.id], ctx, false);
    const self: CombatantRef = { kind: "character", id: rogue.id };

    queueAction(combat, self, "poison-coat", [self], ctx);
    resolveRound(combat, ctx);
    expect(rogue.activeStatusEffects.find((s) => s.statusEffectId === "poison-coated")?.turnsRemaining).toBe(3);

    rogue.cooldownsRemaining["poison-coat"] = 0;
    queueAction(combat, self, "poison-coat", [self], ctx);
    resolveRound(combat, ctx);
    // A refresh must behave like a first cast: still 3 right after the refreshing round, not ticked to 2.
    expect(rogue.activeStatusEffects.find((s) => s.statusEffectId === "poison-coated")?.turnsRemaining).toBe(3);
  });

  test("Poison Coat rank 2: poison-coat (special) and venom-edge (statMod-shaped) tick in lockstep", () => {
    const { ctx } = makeCtx();
    const rogue = ctx.party.find((p) => p.classId === "rogue")!;
    rogue.level = 10; // unlocks poison-coat rank 2 (unlockLevel 7), which also applies venom-edge
    const rat = spawnInto(ctx, "dungeon-rat");
    rat.attack = 0;
    const combat = startCombat("r1", [rat.id], ctx, false);
    const self: CombatantRef = { kind: "character", id: rogue.id };
    const ratRef: CombatantRef = { kind: "monster", id: rat.id };

    queueAction(combat, self, "poison-coat", [self], ctx);
    resolveRound(combat, ctx);
    expect(rogue.activeStatusEffects.find((s) => s.statusEffectId === "poison-coated-ii")?.turnsRemaining).toBe(3);
    expect(rogue.activeStatusEffects.find((s) => s.statusEffectId === "venom-edge")?.turnsRemaining).toBe(3);

    queueAction(combat, self, "stab", [ratRef], ctx);
    resolveRound(combat, ctx);
    expect(rogue.activeStatusEffects.find((s) => s.statusEffectId === "poison-coated-ii")?.turnsRemaining).toBe(2);
    expect(rogue.activeStatusEffects.find((s) => s.statusEffectId === "venom-edge")?.turnsRemaining).toBe(2);
  });

  test("Special, cross-target (Stunned): a target who hasn't acted yet this round ticks within that same round", () => {
    const { ctx } = makeCtx();
    const knight = ctx.party.find((p) => p.classId === "knight")!;
    const rat = spawnInto(ctx, "dungeon-rat");
    const combat = startCombat("r1", [rat.id], ctx, false);
    const knightRef: CombatantRef = { kind: "character", id: knight.id };
    const ratRef: CombatantRef = { kind: "monster", id: rat.id };

    // Simulates a faster attacker's stun landing before this round's turn order reaches Knight.
    knight.activeStatusEffects.push({ statusEffectId: "stunned", turnsRemaining: 1 });
    queueAction(combat, knightRef, "slash", [ratRef], ctx);
    resolveRound(combat, ctx);

    expect(combat.log.some((l) => l.text.includes("stunned"))).toBe(true);
    expect(knight.activeStatusEffects.some((s) => s.statusEffectId === "stunned")).toBe(false);
  });
});

describe("a damage-over-time tick that kills its bearer", () => {
  const summon = (): Summon => ({
    id: "p1-shadow-clone-1", ownerId: "p1", archetypeId: "shadow-clone", name: "Clone", hp: 1, maxHp: 100, attack: 1, defense: 1,
    magicPower: 1, aggro: 1, speed: 1, activeStatusEffects: [], actionsTaken: 0, maxActions: 3,
  });
  const bearers: [string, () => Actor][] = [
    ["hero", () => makeCtx().party[0]!],
    ["monster", () => spawnInto(makeCtx().ctx, "dungeon-rat")],
    ["summon", summon],
  ];

  test.each(bearers)("ends the pass for a %s: no later status heals or strikes the body", (_, make) => {
    const bearer = make();
    bearer.hp = 1;
    bearer.activeStatusEffects = ["poisoned", "sanctified", "burning"].map((statusEffectId) => ({ statusEffectId, turnsRemaining: 3 }));
    const log: LogEntry[] = [];
    tickDotEffects(bearer, { log });
    expect(bearer.hp).toBe(0);
    expect(log.map((entry) => entry.kind)).toEqual(["attack", "death"]);
  });

  test("ends the status that dealt it: its own heal does not follow", () => {
    const hero = makeCtx().party[0]!;
    hero.hp = 1;
    hero.activeStatusEffects = [{ statusEffectId: "poisoned", turnsRemaining: 3 }];
    const effects = getStatusEffect("poisoned").perTurnEffects;
    effects.push({ kind: "heal", amount: 50 });
    try {
      tickDotEffects(hero, { log: [] });
    } finally {
      effects.pop();
    }
    expect(hero.isAlive).toBe(false);
    expect(hero.hp).toBe(0);
  });

  test("a hero it kills in a round is dead at 0 HP when the round ends", () => {
    const { ctx } = makeCtx();
    const hero = ctx.party[0]!;
    const rat = spawnInto(ctx, "dungeon-rat");
    rat.maxHp = rat.hp = 50000;
    const combat = startCombat("r1", [rat.id], ctx, false);
    hero.hp = 1;
    hero.activeStatusEffects = ["poisoned", "sanctified"].map((statusEffectId) => ({ statusEffectId, turnsRemaining: 3 }));
    resolveRound(combat, ctx);
    expect(hero.isAlive).toBe(false);
    expect(hero.hp).toBe(0);
  });

  test("goes on when Guardian Angel brings the bearer back", () => {
    const hero = makeCtx().party[0]!;
    hero.hp = 1;
    hero.activeStatusEffects = ["poisoned", "guardian-angel", "sanctified"].map((statusEffectId) => ({ statusEffectId, turnsRemaining: 3 }));
    tickDotEffects(hero, { log: [] });
    expect(hero.isAlive).toBe(true);
    expect(hero.hp).toBeGreaterThan(Math.round((hero.maxHp * getStatusEffect("guardian-angel").reviveHpPercent!) / 100));
    expect(hero.activeStatusEffects.map((s) => [s.statusEffectId, s.turnsRemaining])).toEqual([["poisoned", 2], ["sanctified", 2]]);
  });
});
