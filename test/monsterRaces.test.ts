import { describe, expect, test } from "bun:test";
import racesJson from "../data/monster-races.json";
import traitsJson from "../data/monster-traits.json";
import { getRace, getTrait, resolveRaceProfile } from "../src/data/monsterRaces";
import { MONSTER_ARCHETYPES, spawnMonster } from "../src/data/monsters";
import { resolveSkillEffect, type Actor } from "../src/engine/resolver";
import type { RaceDefinition, TraitDefinition } from "../src/types";
import { makeCtx } from "./helpers";

describe("monster-races.json / monster-traits.json", () => {
  const races = racesJson as unknown as RaceDefinition[];
  const traits = traitsJson as unknown as TraitDefinition[];

  test("every race has at least 1 subRace and plated trait does not collide with MonsterType", () => {
    expect(races.length).toBeGreaterThan(0);
    for (const race of races) {
      expect(race.subRaces.length).toBeGreaterThanOrEqual(1);
    }
    expect(traits.find((t) => t.id === "armored")).toBeUndefined();
  });

  test("every archetype's race resolves without throwing", () => {
    for (const a of MONSTER_ARCHETYPES) {
      expect(() => resolveRaceProfile(a.race, a.subRace, a.traitIds ?? [])).not.toThrow();
    }
  });
});

describe("resolveRaceProfile", () => {
  const races = racesJson as unknown as RaceDefinition[];
  const traits = traitsJson as unknown as TraitDefinition[];

  test("subRace overrides race keys while inheriting others, and traits add on top (clamped to 100)", () => {
    const raceWithSub = races.find((r) => r.subRaces.length > 0 && Object.keys(r.profile.resistPercent ?? {}).length > 0) ?? races[0]!;
    const sub = raceWithSub.subRaces[0]!;
    const trait = traits[0]!;
    const profile = resolveRaceProfile(raceWithSub.id, sub.id, [trait.id]);

    for (const key of ["physical", "magic", "fire", "ice", "lightning", "poison", "bleed", "holy"] as const) {
      const base = sub.profile.resistPercent?.[key] ?? raceWithSub.profile.resistPercent?.[key] ?? 0;
      const expected = Math.min(100, base + (trait.profile.resistPercent?.[key] ?? 0));
      expect(profile.resistPercent[key]).toBe(expected);
    }
    expect(profile.statBuff.attackPercent).toBe(
      (raceWithSub.profile.statBuff?.attackPercent ?? 0) + (sub.profile.statBuff?.attackPercent ?? 0) + (trait.profile.statBuff?.attackPercent ?? 0),
    );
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
