import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createTestRenderer } from "@opentui/core/testing";
import { App } from "../src/ui/app";
import { Game } from "../src/engine/game";
import { getRoom } from "../src/engine/dungeon";
import { startCombat } from "../src/engine/combat";
import { BALANCE, resistanceConfigError } from "../src/data/balanceConfig";
import { TRAITS, getRace } from "../src/data/monsterRaces";
import { spawnMonster } from "../src/data/monsters";
import { STATUS_EFFECTS, getStatusEffect, statusMechanicsParts, validateStatusEffect } from "../src/data/statusEffects";
import { t } from "../src/data/strings";
import { raceMultiplierFor } from "../src/engine/damageMath";
import { forecastDamage, resolveSkillEffect, specialStatusSnapshot, tickDotEffects, tickSpecialEffects } from "../src/engine/resolver";
import { applyStatusEffectToActor, openWounds } from "../src/engine/statuses";
import { isHelpfulStatusEffect } from "../src/engine/statusRoles";
import type { DamageType, Monster, StatusEffectDefinition } from "../src/types";
import { makeCtx, pinData } from "./helpers";

pinData(
  [BALANCE.combat, { resistance: { maxPercent: 100, maxReductionPercent: 200, minPercent: -100 } }],
  [getRace("shadow-creature"), { subRaces: { 0: { profile: { resistPercent: { bleed: 100, poison: 100 } } } } }],
  [getRace("slime"), { subRaces: { 1: { profile: { resistPercent: { poison: 100 } } }, 2: { profile: { resistPercent: { fire: 100 } } } } }],
  [getRace("elemental"), { subRaces: { 0: { profile: { resistPercent: { fire: 100 } } } } }],
  [getStatusEffect("poison-vulnerable"), { damageTakenByTypePercent: { poison: 30 } }],
);

const TYPES: DamageType[] = ["physical", "magic", "fire", "ice", "lightning", "poison", "bleed", "holy"];
const CUTS = [20, 30, 100, 150, 200, 250];

const cutId = (type: DamageType, percent: number) => `fx-cut-${type}-${percent}`;
const wardId = (type: DamageType) => `fx-ward-${type}`;

const fixtures: StatusEffectDefinition[] = TYPES.flatMap((type) => CUTS.map((percent) => ({
  id: cutId(type, percent), name: cutId(type, percent), description: "x", perTurnEffects: [], resistReductionPercent: { [type]: percent },
})));

beforeAll(() => {
  STATUS_EFFECTS.push(...fixtures);
  for (const type of TYPES) TRAITS.push({ id: wardId(type), name: wardId(type), profile: { resistPercent: { [type]: 100 } } } as never);
});
afterAll(() => {
  for (const def of fixtures) STATUS_EFFECTS.splice(STATUS_EFFECTS.findIndex((s) => s.id === def.id), 1);
  for (const type of TYPES) TRAITS.splice(TRAITS.findIndex((trait) => trait.id === wardId(type)), 1);
});

/** A monster with no resistance or weakness of its own and no DEF, so damage reads as the multiplier alone. */
function dummy(warded?: DamageType): Monster {
  const m = spawnMonster("goblin", 1);
  Object.assign(m, { race: "beast", subRace: "predator", traitIds: warded ? [wardId(warded)] : [], defense: 0, hp: 100000, maxHp: 100000 });
  return m;
}

const cut = (m: Monster, type: DamageType, percent: number) => m.activeStatusEffects.push({ statusEffectId: cutId(type, percent), turnsRemaining: 2 });

function blow(target: Monster, type: DamageType): number {
  const source = makeCtx().party[0]!;
  return resolveSkillEffect({ kind: "damage", amount: 100, offenseMultiplierPercent: 0, damageType: type }, source, target, { log: [] });
}

describe("resistance reductions", () => {
  for (const type of TYPES) {
    test(`${type}: from 100, 0 and -100 resistance`, () => {
      const warded = dummy(type);
      expect(blow(warded, type)).toBe(0);
      cut(warded, type, 30);
      cut(warded, type, 20);
      expect(blow(warded, type)).toBe(50);

      const plain = dummy();
      expect(blow(plain, type)).toBe(100);
      cut(plain, type, 30);
      cut(plain, type, 20);
      expect(blow(plain, type)).toBe(150);

      const floored = dummy();
      cut(floored, type, 100);
      expect(blow(floored, type)).toBe(200);
      cut(floored, type, 30);
      expect(blow(floored, type)).toBe(200);
    });
  }

  test("reductions add up in points, and their total counts up to the declared limit", () => {
    const warded = dummy("fire");
    cut(warded, "fire", 150);
    expect(raceMultiplierFor(warded, "fire")).toBe(1.5);
    cut(warded, "fire", 100);
    expect(raceMultiplierFor(warded, "fire")).toBe(2);

    const limit = BALANCE.combat.resistance.maxReductionPercent;
    BALANCE.combat.resistance.maxReductionPercent = 120;
    try {
      expect(raceMultiplierFor(warded, "fire")).toBeCloseTo(1.2);
    } finally {
      BALANCE.combat.resistance.maxReductionPercent = limit;
    }
  });

  test("a cut to one damage type leaves the others alone", () => {
    const m = dummy("ice");
    cut(m, "fire", 200);
    expect(blow(m, "ice")).toBe(0);
    expect(blow(m, "physical")).toBe(100);
  });

  test("weakness applies after resistance", () => {
    const m = dummy();
    cut(m, "holy", 200);
    applyStatusEffectToActor(m, "condemned", 3, { log: [] });
    expect(raceMultiplierFor(m, "holy")).toBeCloseTo(2 * (1 + getStatusEffect("condemned").weakPercent!.holy! / 100));
  });

  test("once the status expires the base resistance is back", () => {
    const m = dummy("poison");
    applyStatusEffectToActor(m, cutId("poison", 30), 1, { log: [] });
    expect(raceMultiplierFor(m, "poison")).toBeCloseTo(0.3);
    tickSpecialEffects(m, specialStatusSnapshot(m), { log: [] });
    for (const id of m.activeStatusEffects.map((s) => s.statusEffectId)) expect(id).not.toBe(cutId("poison", 30));
    expect(blow(m, "poison")).toBe(0);
  });

  test("a source that ignores resistance keeps the gain from a cut below zero", () => {
    const m = dummy("poison");
    expect(raceMultiplierFor(m, "poison", true)).toBe(1);
    cut(m, "poison", 150);
    expect(raceMultiplierFor(m, "poison", true)).toBe(1.5);
  });
});

const PROFILES = [
  { archetype: "ghost", type: "poison", status: "poisoned" },
  { archetype: "swamp-slime", type: "poison", status: "poisoned" },
  { archetype: "lava-slime", type: "fire", status: "burning" },
  { archetype: "fire-elemental", type: "fire", status: "burning" },
] as const;

describe("a resistance of 100 can be reduced", () => {
  for (const { archetype, type, status } of PROFILES) {
    test(`${archetype}: ${status} is refused until ${type} resistance drops`, () => {
      const m = spawnMonster(archetype, 1);
      applyStatusEffectToActor(m, status, 3, { log: [] });
      expect(m.activeStatusEffects).toHaveLength(0);
      expect(blow(m, type)).toBe(0);

      cut(m, type, 30);
      applyStatusEffectToActor(m, status, 3, { log: [] });
      expect(m.activeStatusEffects.map((s) => s.statusEffectId)).toContain(status);
      const before = m.hp;
      tickDotEffects(m, { log: [] });
      expect(m.hp).toBeLessThan(before);
      expect(blow(m, type)).toBeGreaterThan(0);
    });
  }

  test("Burning deals Fire damage", () => {
    for (const effect of getStatusEffect("burning").perTurnEffects) expect(effect.damageType).toBe("fire");
  });

  test("a forecast reads the same resistance as the hit, including when resistance is ignored", () => {
    const source = makeCtx().party[0]!;
    const m = dummy("fire");
    cut(m, "fire", 30);
    const effect = { kind: "damage" as const, amount: 100, offenseMultiplierPercent: 0, damageType: "fire" as const };
    expect(forecastDamage(effect, source, m, { isCrit: false })).toBe(30);
    expect(forecastDamage(effect, source, m, { isCrit: false, ignoreStatusResistance: true })).toBe(100);
  });

  test("a wound of a resisted type lands once resistance drops", () => {
    const m = dummy("physical");
    m.activeStatusEffects.push({ statusEffectId: "deep-wound", turnsRemaining: 2 });
    const type = getStatusEffect("deep-wound").woundOnHit!.damageType;
    m.traitIds = [wardId(type)];
    const source = makeCtx().party[0]!;
    openWounds(m, source, { log: [] }, 0);
    expect(m.hp).toBe(m.maxHp);
    cut(m, type, 30);
    openWounds(m, source, { log: [] }, 0);
    expect(m.hp).toBeLessThan(m.maxHp);
  });
});

describe("Poison Vulnerable", () => {
  const def = () => getStatusEffect("poison-vulnerable");
  const taken = () => 1 + def().damageTakenByTypePercent!.poison! / 100;
  const reduced = () => def().resistReductionPercent!.poison! / 100;

  test("raises every source of poison damage by its share, once", () => {
    const m = dummy();
    applyStatusEffectToActor(m, "poison-vulnerable", 3, { log: [] });
    const multiplier = (1 + reduced()) * taken();
    expect(blow(m, "poison")).toBe(Math.round(100 * multiplier));
    expect(blow(m, "fire")).toBe(100);

    const plain = dummy();
    m.hp = m.maxHp;
    for (const target of [plain, m]) applyStatusEffectToActor(target, "poisoned", 3, { log: [] });
    for (const target of [plain, m]) tickDotEffects(target, { log: [] });
    expect(Math.abs((m.maxHp - m.hp) - (plain.maxHp - plain.hp) * multiplier)).toBeLessThanOrEqual(1);
  });

  test("at -100 effective resistance it multiplies poison by 2.6", () => {
    const m = dummy();
    applyStatusEffectToActor(m, "poison-vulnerable", 3, { log: [] });
    cut(m, "poison", 100);
    expect(blow(m, "poison")).toBe(260);
  });

  test("is a harmful status that names what it does", () => {
    expect(isHelpfulStatusEffect({ ...def(), harmful: undefined })).toBe(false);
    expect(statusMechanicsParts(def())).toEqual([
      t("item.effectResistDown", { type: "poison", percent: def().resistReductionPercent!.poison! }),
      t("item.effectWeakTo", { type: "poison", percent: def().damageTakenByTypePercent!.poison! }),
    ]);
  });
});

describe("resistance data", () => {
  const status = (over: object) => ({ id: "fx-bad", name: "x", description: "x", perTurnEffects: [], ...over }) as StatusEffectDefinition;

  test("a status naming an unknown damage type or a negative amount is rejected", () => {
    for (const key of ["resistReductionPercent", "damageTakenByTypePercent"]) {
      expect(() => validateStatusEffect(status({ [key]: { acid: 10 } }))).toThrow(key);
      expect(() => validateStatusEffect(status({ [key]: { fire: -1 } }))).toThrow(key);
      expect(() => validateStatusEffect(status({ [key]: { fire: 10 } }))).not.toThrow();
    }
  });

  test("the limits in balance config are checked", () => {
    expect(resistanceConfigError(BALANCE.combat.resistance)).toBeNull();
    expect(resistanceConfigError({ maxReductionPercent: -1, minPercent: -100, maxPercent: 100 })).toContain("maxReductionPercent");
    expect(resistanceConfigError({ maxReductionPercent: 200, minPercent: 50, maxPercent: 10 })).toContain("minPercent");
    expect(resistanceConfigError(undefined as never)).not.toBeNull();
  });
});

test("the monster viewer shows the resistance in effect", async () => {
  const game = new Game(3);
  const room = getRoom(game.state.floor, game.state.currentRoomId);
  const ghost = spawnMonster("ghost", 1);
  cut(ghost, "poison", 30);
  cut(ghost, "bleed", 150);
  game.ctx.monsters.push(ghost);
  Object.assign(room, { type: "combat", monsterIds: [ghost.id], cleared: false });
  game.state.combat = startCombat(room.id, room.monsterIds, game.ctx, false);
  const setup = await createTestRenderer({ width: 150, height: 65 });
  new App(setup.renderer, game);
  await setup.renderOnce();
  setup.mockInput.pressKey("v");
  await setup.renderOnce();
  const frame = setup.captureCharFrame();
  expect(frame).toContain("Poison 70%");
  expect(frame).toContain("Bleed -50%");
});
