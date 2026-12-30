import { describe, expect, test } from "bun:test";
import { computeDamage, computeMatchup, computeMonster, computeSkillPreview, levelByDepthFloorSeed, previewSkillDamage, simulateLevelByDepth } from "../tools/game-editor/calc";
import { getEffectiveSkill, getSkill } from "../src/data/classes";
import { BALANCE } from "../src/data/balanceConfig";
import { createFloor } from "../src/data/floor";
import { Rng } from "../src/engine/rng";
import type { Room } from "../src/types";
import { pinAccuracy, pinData } from "./helpers";
import { gapHitChance, mitigatedOffense } from "../src/engine/damageMath";
import { getFearAccuracyPenalty } from "../src/engine/resolver";
import { MONSTER_ARCHETYPES } from "../src/data/monsters";

pinData(
  [getSkill("rending-frenzy"), { ranks: { 0: { effects: { 0: { amount: 5, offenseMultiplierPercent: 45 }, 1: { amount: 5, offenseMultiplierPercent: 45 } } } } }],
);

test("skill preview scales defense with the chosen floor", () => {
  const preview = computeSkillPreview({ skillId: "basic-attack", sourceAttack: 100, targetDefense: 80, floorDepth: 120 });
  if ("error" in preview) throw new Error(preview.error);
  expect(preview.totalFinalDamage).toBe(Math.round(mitigatedOffense(100, 80, 120)));
});

test("multi-hit preview separates the primary and other enemy", () => {
  const skill = getEffectiveSkill(getSkill("rending-frenzy"), 10);
  const preview = previewSkillDamage(skill, { attack: 100 }, { defense: 0 }, 1, true);
  expect(preview.totalFinalDamage).toBe(150);
  expect(preview.perEffect.map((effect) => [effect.hitCount, effect.target])).toEqual([[2, "primary"], [1, "randomOtherEnemy"]]);
});

test("random hit range shows its bounds and averages damage per target", () => {
  const skill = getEffectiveSkill(getSkill("shuriken-storm"), 65);
  const preview = previewSkillDamage(skill, { attack: 100 }, { defense: 0 }, 1, true);
  const hit = preview.perEffect[0]!;
  expect(hit.hitCountRange).toEqual({ min: 2, max: 3 });
  expect(hit.hitCount).toBe(2.5);
  expect(preview.totalFinalDamage).toBe(hit.finalDamage * 2.5);
  expect(preview.totalExpectedDamage).toBe(hit.expectedDamage! * 2.5);
});

test("random hit range includes extra-hit chance in the average", () => {
  const skill = getEffectiveSkill(getSkill("shuriken-storm"), 65);
  const effect = { ...skill.effects![0]!, extraHitChance: 0.5 };
  const preview = previewSkillDamage({ ...skill, effects: [effect] }, { attack: 100 }, { defense: 0 }, 1, true);
  expect(preview.totalFinalDamage).toBe(preview.perEffect[0]!.finalDamage * 3.75);
});

describe("game-editor computeDamage: the range of one swing", () => {
  const hit = () => {
    const result = computeDamage({ offense: 100, defense: 20, amount: 30 });
    if ("error" in result) throw new Error(result.error);
    return result;
  };

  test("brackets the unvaried damage by combat.damageVariancePercent", () => {
    const { rawTotal, finalDamage, finalDamageMin, finalDamageMax } = hit();
    const p = BALANCE.combat.damageVariancePercent / 100;
    expect(finalDamageMin).toBe(Math.max(1, Math.floor(rawTotal * (1 - p))));
    expect(finalDamageMax).toBe(Math.max(1, Math.ceil(rawTotal * (1 + p))));
    expect(finalDamageMin).toBeLessThanOrEqual(finalDamage);
    expect(finalDamageMax).toBeGreaterThanOrEqual(finalDamage);
  });

  test("is never below 1, whatever the variance", () => {
    const result = computeDamage({ offense: 0, defense: 500, amount: 0 });
    if ("error" in result) throw new Error(result.error);
    expect(result.finalDamageMin).toBeGreaterThanOrEqual(1);
  });
});

describe("game-editor simulateLevelByDepth: one path per floor", () => {
  const floorExp = (seed: number) => {
    const { floor, monsters } = createFloor(new Rng(levelByDepthFloorSeed(seed)), 1);
    const roomsById = new Map(floor.rooms.map((r) => [r.id, r]));
    const expById = new Map(monsters.map((m) => [m.id, m.expReward]));
    const roomExp = (room: Room) => room.monsterIds.reduce((sum, id) => sum + (expById.get(id) ?? 0), 0);
    const pathBound = (room: Room, pick: (...xs: number[]) => number): number =>
      roomExp(room) + (room.connectedRoomIds.length === 0 ? 0 : pick(...room.connectedRoomIds.map((id) => pathBound(roomsById.get(id)!, pick))));
    const entry = roomsById.get(floor.entryRoomId)!;
    return {
      minPath: pathBound(entry, Math.min),
      maxPath: pathBound(entry, Math.max),
      everyRoom: floor.rooms.reduce((sum, r) => sum + roomExp(r), 0),
    };
  };

  test("counts the EXP of one entry-to-guard path", () => {
    const { minPath, maxPath } = floorExp(0);
    const [row] = simulateLevelByDepth(1, 1);
    expect(row!.avgPartyExp).toBeGreaterThanOrEqual(minPath);
    expect(row!.avgPartyExp).toBeLessThanOrEqual(maxPath);
  });

  test("leaves out the branch rooms off that path", () => {
    const seeds = 20;
    let everyRoom = 0;
    for (let seed = 0; seed < seeds; seed++) everyRoom += floorExp(seed).everyRoom;
    const [row] = simulateLevelByDepth(seeds, 1);
    expect(row!.avgPartyExp).toBeLessThan(everyRoom / seeds);
  });

  test("returns one row per depth with EXP that never drops", () => {
    const rows = simulateLevelByDepth(3, 10);
    expect(rows.map((r) => r.depth)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    for (let i = 1; i < rows.length; i++) expect(rows[i]!.avgPartyExp).toBeGreaterThanOrEqual(rows[i - 1]!.avgPartyExp);
  });
});

describe("previewSkillDamage", () => {
  test("a damage effect that scales with attack and magic power reads both", () => {
    const skill = getEffectiveSkill(getSkill("cross-slash"), 10);
    const preview = (magicPower: number) => previewSkillDamage(skill, { attack: 20, magicPower }, { defense: 0 }, 1, true).totalFinalDamage;
    expect(preview(30)).toBeGreaterThan(preview(0));
  });
});

test("a computed monster reports its accuracy beside its speed", () => {
  const archetype = MONSTER_ARCHETYPES.find((a) => a.roles.includes("normal"))!;
  const monster = computeMonster(archetype.id, 1, "normal");
  if ("error" in monster) throw new Error(monster.error);
  expect(monster.final.accuracy).toBe(archetype.baseAccuracy);
});

describe("game-editor hit chance: accuracy against speed", () => {
  // Every point of gap either way changes the chance.
  pinAccuracy({ neutralBand: 0, floorHitPercent: 0, floorGap: 40, certainHitGap: 40 });
  const fear = 3;
  const calmShare = () => 1 - getFearAccuracyPenalty(fear);
  const damage = (opts: Partial<Parameters<typeof computeDamage>[0]>) => {
    const result = computeDamage({ offense: 100, defense: 0, amount: 0, fearTier: fear, ...opts });
    if ("error" in result) throw new Error(result.error);
    return result;
  };
  const skillOf = (id: string) => getEffectiveSkill(getSkill(id), 100);
  const hitOf = (skill: ReturnType<typeof skillOf>, accuracy: number, speed: number, sourceIsCharacter: boolean) =>
    previewSkillDamage(skill, { attack: 100, accuracy }, { defense: 0, speed }, fear, sourceIsCharacter).perEffect[0]!.hitChancePercent!;

  test("a character's chance is the gap chance times what Fear leaves", () => {
    const result = damage({ accuracy: 10, targetSpeed: 25 });
    expect(result.hitChancePercent).toBeCloseTo(gapHitChance(15) * calmShare() * 100);
    expect(result.expectedDamage).toBeCloseTo(result.finalDamage * gapHitChance(15) * calmShare(), 1);
  });

  test("a monster rolls the gap too", () => {
    expect(damage({ accuracy: 10, targetSpeed: 25, sourceIsCharacter: false }).hitChancePercent).toBeCloseTo(gapHitChance(15) * 100);
  });

  test("free-typed numbers with no speeds use a gap of 0", () => {
    expect(damage({ sourceIsCharacter: false }).hitChancePercent).toBeCloseTo(gapHitChance(0) * 100);
    expect(damage({}).hitChancePercent).toBeCloseTo(gapHitChance(0) * calmShare() * 100);
  });

  test("a skill that always hits and an ultimate show a certain hit", () => {
    const basic = skillOf("rending-frenzy");
    expect(hitOf(basic, 10, 25, true)).toBeLessThan(100);
    expect(hitOf({ ...basic, alwaysHits: true }, 10, 25, true)).toBe(100);
    expect(hitOf({ ...basic, isUltimate: true }, 10, 25, true)).toBe(100);
  });

  test("the skill preview reads the picked attacker's accuracy and target's speed", () => {
    const preview = computeSkillPreview({ skillId: "basic-attack", sourceAttack: 50, sourceAccuracy: 10, targetDefense: 0, targetSpeed: 25, sourceIsCharacter: false });
    if ("error" in preview) throw new Error(preview.error);
    expect(preview.perEffect[0]!.hitChancePercent).toBeCloseTo(gapHitChance(15) * 100);
  });

  test("the matchup rolls each side's accuracy against the other's speed", () => {
    const archetype = MONSTER_ARCHETYPES.find((a) => a.roles.includes("normal"))!;
    const matchup = computeMatchup({ classId: "rogue", level: 10, archetypeId: archetype.id, depth: 1, tier: "normal" });
    if ("error" in matchup) throw new Error(matchup.error);
    const { character, monster } = matchup;
    const outgoing = matchup.outgoing.flatMap((preview) => preview.perEffect)[0]!;
    expect(outgoing.hitChancePercent).toBeCloseTo(gapHitChance(monster.final.speed - character.final.accuracy) * 100);
    const incoming = matchup.incoming[0]!.perEffect[0]!;
    expect(incoming.hitChancePercent).toBeCloseTo(gapHitChance(character.final.speed - monster.final.accuracy) * 100);
  });
});
