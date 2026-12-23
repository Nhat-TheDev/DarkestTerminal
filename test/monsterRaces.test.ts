import { describe, expect, test } from "bun:test";
import racesJson from "../data/monster-races.json";
import { getRace, getTrait, resolveRaceProfile } from "../src/data/monsterRaces";
import { MONSTER_ARCHETYPES, spawnMonster } from "../src/data/monsters";
import { resolveSkillEffect, type Actor } from "../src/engine/resolver";
import type { RaceDefinition } from "../src/types";
import { makeCtx, pinData } from "./helpers";
import { BALANCE } from "../src/data/balanceConfig";

pinData(
  [BALANCE.combat, { resistance: { maxPercent: 100 } }],
  [getRace("undead"), { subRaces: { 0: { profile: { resistPercent: { bleed: 100 } } } } }],
);

describe("monster-races.json / monster-traits.json", () => {
  const races = racesJson as unknown as RaceDefinition[];

  test("every race has at least 1 subRace and plated trait does not collide with MonsterType", () => {
    expect(races.length).toBeGreaterThan(0);
    for (const race of races) {
      expect(race.subRaces.length).toBeGreaterThanOrEqual(1);
    }
    expect(() => getTrait("armored")).toThrow();
  });

  test("every archetype's race resolves without throwing", () => {
    for (const a of MONSTER_ARCHETYPES) {
      expect(() => resolveRaceProfile(a.race, a.subRace, a.traitIds ?? [])).not.toThrow();
    }
  });
});

describe("resolveRaceProfile", () => {
  const races = racesJson as unknown as RaceDefinition[];

  test("subRace overrides race keys while inheriting others", () => {
    const raceWithSub = races.find((r) => r.subRaces.length > 0 && Object.keys(r.profile.resistPercent ?? {}).length > 0) ?? races[0]!;
    const sub = raceWithSub.subRaces[0]!;
    const trait = getTrait("venomous");
    const profile = resolveRaceProfile(raceWithSub.id, sub.id, [trait.id]);

    for (const key of ["physical", "magic", "fire", "ice", "lightning", "poison", "bleed", "holy"] as const) {
      const base = sub.profile.resistPercent?.[key] ?? raceWithSub.profile.resistPercent?.[key] ?? 0;
      const expected = Math.min(100, base + (trait.profile.resistPercent?.[key] ?? 0));
      expect(profile.resistPercent[key]).toBe(expected);
    }
  });

  test("two nonzero trait bonuses add to the base speed", () => {
    const ids = ["flying", "swift"];
    const bonuses = ids.map((id) => getTrait(id).profile.statBuff!.speedFlat!);
    for (const bonus of bonuses) expect(bonus).toBeGreaterThan(0);
    const base = resolveRaceProfile("beast", "predator", []).statBuff.speedFlat;
    expect(resolveRaceProfile("beast", "predator", ids).statBuff.speedFlat).toBe(base + bonuses[0]! + bonuses[1]!);
  });

  test("poison resistance above 100 is capped after applying a trait", () => {
    const base = resolveRaceProfile("shadow-creature", "wraithkin", []).resistPercent.poison;
    const bonus = getTrait("venomous").profile.resistPercent!.poison!;
    expect(base + bonus).toBeGreaterThan(100);
    expect(resolveRaceProfile("shadow-creature", "wraithkin", ["venomous"]).resistPercent.poison).toBe(100);
  });

  test("getRace and getTrait throw on unknown ids", () => {
    expect(() => getRace("not-a-real-race")).toThrow();
    expect(() => getTrait("not-a-real-trait")).toThrow();
  });
});

describe("end-to-end: character skill -> damageType -> race resist/weak -> final damage", () => {
  test("100% resist yields 0 damage, partial resist reduces damage, and Character targets are unaffected", () => {
    const immune = MONSTER_ARCHETYPES.find((a) => resolveRaceProfile(a.race, a.subRace, a.traitIds ?? []).resistPercent.bleed === 100)!;
    const immuneMonster = spawnMonster(immune.id, 1);
    expect(resolveSkillEffect({ kind: "damage", amount: 5, damageType: "bleed" }, immuneMonster as unknown as Actor, immuneMonster as unknown as Actor, { log: [] })).toBe(0);

    const partial = MONSTER_ARCHETYPES.find((a) => {
      const r = resolveRaceProfile(a.race, a.subRace, a.traitIds ?? []).resistPercent.poison;
      return r > 0 && r < 100;
    })!;
    const neutral = MONSTER_ARCHETYPES.find((a) => {
      const p = resolveRaceProfile(a.race, a.subRace, a.traitIds ?? []);
      return p.resistPercent.poison === 0 && p.weakPercent.poison === 0;
    })!;
    const mPartial = spawnMonster(partial.id, 1);
    const mNeutral = spawnMonster(neutral.id, 1);
    mPartial.defense = 0;
    mNeutral.defense = 0;
    const poisonTick = { kind: "damage" as const, amount: 10, damageType: "poison" as const };
    const dealtPartial = resolveSkillEffect(poisonTick, mPartial as unknown as Actor, mPartial as unknown as Actor, { log: [] });
    const dealtNeutral = resolveSkillEffect(poisonTick, mNeutral as unknown as Actor, mNeutral as unknown as Actor, { log: [] });
    expect(dealtPartial).toBeGreaterThan(0);
    expect(dealtPartial).toBeLessThan(dealtNeutral);

    const { ctx } = makeCtx();
    const target = ctx.party[0]!;
    const before = target.hp;
    const dealt = resolveSkillEffect({ kind: "damage", amount: 10, damageType: "bleed" }, immuneMonster as unknown as Actor, target, { log: [] });
    expect(dealt).toBeGreaterThan(0);
    expect(target.hp).toBeLessThan(before);
  });
});
