import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { applyOnHitRider, combatHooks } from "../src/engine/combatHooks";
import { resolveSkillEffect, tickStatModEffects, type Actor } from "../src/engine/resolver";
import { spawnMonster } from "../src/data/monsters";
import { getClass } from "../src/data/classes";
import { ABILITIES, getAbility } from "../src/data/abilities";
import { ARTIFACTS } from "../src/data/artifacts";
import { STATUS_EFFECTS, getStatusEffect } from "../src/data/statusEffects";
import type { ArtifactEffect } from "../src/types";
import { artifactFixtures, makeCtx, pinData } from "./helpers";

pinData(
  [getClass("mage").passiveSkill, { ranks: { 3: { durationTurns: 3 } } }],
  [getClass("rogue").passiveSkill, { ranks: { 0: { bonusFlat: 2, bonusPercent: 5 }, 3: { bonusFlat: 12 } } }],
  [getStatusEffect("shredded-iii"), { perTurnEffects: { 0: { amount: -12 } } }],
);

type PoisonOnHit = Extract<ArtifactEffect, { kind: "poisonOnHit" }>;

function fireOnDamageDealt(source: Actor, target: Actor, damage: number, ctx: ReturnType<typeof makeCtx>["ctx"]): void {
  for (const hook of combatHooks) hook.onDamageDealt?.(source, target, damage, ctx, []);
}

/** Runs `run` with `obj[key]` temporarily replaced, so a test can prove a hook reads a data value rather than matching it by coincidence. */
function withOverride<T extends object, K extends keyof T>(obj: T, key: K, value: T[K], run: () => void): void {
  const original = obj[key];
  obj[key] = value;
  try {
    run();
  } finally {
    obj[key] = original;
  }
}

describe("Rogue passive: bonus poison damage vs. poisoned targets", () => {
  test("a Rogue's hit on a poisoned target deals bonus poison-type damage", () => {
    const { ctx } = makeCtx();
    ctx.rng.next = () => 0.5; // no damage variance, no crit
    const rogue = ctx.party.find((p) => p.classId === "rogue")!;
    rogue.level = 35; // rank 3: +20% + 12 flat
    const target = spawnMonster("goblin", 1); // no poison resist, safe baseline
    resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId: "poisoned" }, rogue, target, { log: [] });
    const before = target.hp;
    fireOnDamageDealt(rogue, target, 10, ctx);
    expect(target.hp).toBeLessThan(before);
    // bonus = round(10 * 0.20) + 12 = 14
    expect(before - target.hp).toBe(14);
  });

  test("no bonus applies when the target has no poison-family status active", () => {
    const { ctx } = makeCtx();
    const rogue = ctx.party.find((p) => p.classId === "rogue")!;
    rogue.level = 35;
    const target = spawnMonster("goblin", 1);
    const before = target.hp;
    fireOnDamageDealt(rogue, target, 10, ctx);
    expect(target.hp).toBe(before);
  });

  test("rank 0, below level 5, already adds 5% + 2", () => {
    const { ctx } = makeCtx();
    const rogue = ctx.party.find((p) => p.classId === "rogue")!;
    rogue.level = 1;
    const target = spawnMonster("goblin", 1);
    resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId: "poisoned" }, rogue, target, { log: [] });
    const before = target.hp;
    fireOnDamageDealt(rogue, target, 10, ctx);
    // round(10 * 0.05) + 2 = 3
    expect(before - target.hp).toBe(3);
  });
});

describe("Mage passive: stacking defense shred on hit", () => {
  test("a Mage's hit stacks the shredded status on the target, reducing its defense", () => {
    const { ctx } = makeCtx();
    const mage = ctx.party.find((p) => p.classId === "mage")!;
    mage.level = 35; // rank 3: -10% / -12 flat, whichever is larger in magnitude
    const target = spawnMonster("goblin", 1);
    target.defense = 40;
    const before = target.defense;
    fireOnDamageDealt(mage, target, 10, ctx);
    // max(12, round(40 * 10 / 100)) = max(12, 4) = 12
    expect(target.defense).toBe(before - 12);
    expect(target.activeStatusEffects.find((s) => s.statusEffectId === "shredded-iii")?.stacks).toBe(1);
  });

  test("a 2nd hit adds another stack, up to maxStacks", () => {
    const { ctx } = makeCtx();
    const mage = ctx.party.find((p) => p.classId === "mage")!;
    mage.level = 35;
    const target = spawnMonster("goblin", 1);
    target.defense = 40;
    fireOnDamageDealt(mage, target, 10, ctx);
    fireOnDamageDealt(mage, target, 10, ctx);
    expect(target.activeStatusEffects.find((s) => s.statusEffectId === "shredded-iii")?.stacks).toBe(2);
    expect(target.defense).toBe(40 - 12 - 12);
  });

  test("the shred lasts 3 turns: still on the target after 2 round-end ticks, gone after the 3rd", () => {
    const { ctx } = makeCtx();
    const mage = ctx.party.find((p) => p.classId === "mage")!;
    mage.level = 35;
    const target = spawnMonster("goblin", 1);
    target.defense = 40;
    const shred = () => target.activeStatusEffects.find((s) => s.statusEffectId === "shredded-iii");
    fireOnDamageDealt(mage, target, 10, ctx);
    expect(shred()?.turnsRemaining).toBe(3);
    tickStatModEffects(target, { log: [] });
    tickStatModEffects(target, { log: [] });
    expect(shred()?.turnsRemaining).toBe(1);
    expect(target.defense).toBe(40 - 12);
    tickStatModEffects(target, { log: [] });
    expect(shred()).toBeUndefined();
    expect(target.defense).toBe(40);
  });

  test("a later hit refreshes the shred back to its full duration", () => {
    const { ctx } = makeCtx();
    const mage = ctx.party.find((p) => p.classId === "mage")!;
    mage.level = 35;
    const target = spawnMonster("goblin", 1);
    const shred = () => target.activeStatusEffects.find((s) => s.statusEffectId === "shredded-iii");
    fireOnDamageDealt(mage, target, 10, ctx);
    tickStatModEffects(target, { log: [] });
    tickStatModEffects(target, { log: [] });
    expect(shred()?.turnsRemaining).toBe(1);
    fireOnDamageDealt(mage, target, 10, ctx);
    expect(shred()?.turnsRemaining).toBe(3);
    expect(shred()?.stacks).toBe(2);
  });

  test("Rank 0 applies its own weaker shred below level 5", () => {
    const { ctx } = makeCtx();
    const mage = ctx.party.find((p) => p.classId === "mage")!;
    mage.level = 1;
    const target = spawnMonster("goblin", 1);
    const before = target.defense;
    fireOnDamageDealt(mage, target, 10, ctx);
    expect(target.defense).toBeLessThan(before);
    expect(target.activeStatusEffects.map((s) => s.statusEffectId)).toEqual(["shredded-0"]);
  });
});

describe("Class passive hooks fire on the declared fields, not the class id", () => {
  test("a Knight given the Rogue's passive deals its bonus on a poisoned target", () => {
    withOverride(getClass("knight"), "passiveSkill", getClass("rogue").passiveSkill, () => {
      const { ctx } = makeCtx();
      ctx.rng.next = () => 0.5; // no damage variance, no crit
      const knight = ctx.party.find((p) => p.classId === "knight")!;
      knight.level = 35;
      const target = spawnMonster("goblin", 1);
      resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId: "poisoned" }, knight, target, { log: [] });
      const before = target.hp;
      fireOnDamageDealt(knight, target, 10, ctx);
      expect(before - target.hp).toBe(14);
    });
  });

  test("a Knight given the Mage's passive shreds on hit", () => {
    withOverride(getClass("knight"), "passiveSkill", getClass("mage").passiveSkill, () => {
      const { ctx } = makeCtx();
      const knight = ctx.party.find((p) => p.classId === "knight")!;
      knight.level = 35;
      const target = spawnMonster("goblin", 1);
      fireOnDamageDealt(knight, target, 10, ctx);
      expect(target.activeStatusEffects.some((s) => s.statusEffectId === "shredded-iii")).toBe(true);
    });
  });
});

describe("On-hit statuses read their status and duration from the effect that grants them", () => {
  const poisonedOn = (target: Actor) => target.activeStatusEffects.find((s) => s.statusEffectId === "poisoned");

  test("a rider's hit applies its status for the onHitDurationTurns of the effect that granted the rider", () => {
    const { ctx } = makeCtx();
    const rogue = ctx.party.find((p) => p.classId === "rogue")!;
    resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId: "poison-coated", durationTurns: 3, onHitDurationTurns: 4 }, rogue, rogue, { log: [] });
    const target = spawnMonster("goblin", 1);
    applyOnHitRider(rogue, target, []);
    expect(poisonedOn(target)?.turnsRemaining).toBe(4);
  });

  test("granting the rider again without onHitDurationTurns keeps the earlier value", () => {
    const { ctx } = makeCtx();
    const rogue = ctx.party.find((p) => p.classId === "rogue")!;
    resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId: "poison-coated", durationTurns: 3, onHitDurationTurns: 4 }, rogue, rogue, { log: [] });
    resolveSkillEffect({ kind: "applyStatusEffect", statusEffectId: "poison-coated", durationTurns: 3 }, rogue, rogue, { log: [] });
    const target = spawnMonster("goblin", 1);
    applyOnHitRider(rogue, target, []);
    expect(poisonedOn(target)?.turnsRemaining).toBe(4);
  });

  test("an Ability poison proc reads the supplied status and duration", () => {
    const ability = getAbility("battle-instinct");
    const effect: PoisonOnHit = { kind: "poisonOnHit", chance: 100, statusEffectId: "burning", durationTurns: 4 };
    ability.effects.push(effect);
    try {
      const { ctx } = makeCtx(1);
      const bearer = ctx.party.find((member) => member.classId === "knight")!;
      bearer.equippedAbilityId = ability.id;
      const target = spawnMonster("goblin", 1);
      fireOnDamageDealt(bearer, target, 10, ctx);
      expect(target.activeStatusEffects.find((status) => status.statusEffectId === "burning")?.turnsRemaining).toBe(4);
    } finally {
      ability.effects.pop();
    }
  });

  test("every status application declared on a modern Artifact names a real status and whole tick duration", () => {
    const effects = ARTIFACTS.flatMap((artifact) => artifact.rules ?? []).flatMap((rule) => rule.operations)
      .filter((effect) => effect.kind === "applyStatusAfterDirectHit");
    expect(effects.length).toBeGreaterThan(0);
    for (const effect of effects) {
      expect(() => getStatusEffect(effect.statusEffectId)).not.toThrow();
      expect(Number.isInteger(effect.turns) && effect.turns >= 1).toBe(true);
    }
  });

  test("every effect in data/*.json that grants an on-hit rider declares onHitDurationTurns", () => {
    const riderIds = new Set(STATUS_EFFECTS.filter((s) => s.onHitStatusEffectId).map((s) => s.id));
    const missing: string[] = [];
    const walk = (node: unknown, where: string): void => {
      if (Array.isArray(node)) node.forEach((v, i) => walk(v, `${where}[${i}]`));
      else if (node && typeof node === "object") {
        const effect = node as { kind?: string; statusEffectId?: string; alsoApplyStatusEffectIds?: string[]; onHitDurationTurns?: number };
        const granted = [effect.statusEffectId, ...(effect.alsoApplyStatusEffectIds ?? [])];
        if (effect.kind === "applyStatusEffect" && granted.some((id) => id !== undefined && riderIds.has(id)) && effect.onHitDurationTurns === undefined) missing.push(where);
        for (const [key, value] of Object.entries(node)) walk(value, `${where}.${key}`);
      }
    };
    const dataDir = join(import.meta.dir, "..", "data");
    for (const file of readdirSync(dataDir).filter((f) => f.endsWith(".json") && f !== "strings.json" && f !== "sprites.json")) {
      walk(JSON.parse(readFileSync(join(dataDir, file), "utf8")), file);
    }
    expect(missing).toEqual([]);
  });
});
